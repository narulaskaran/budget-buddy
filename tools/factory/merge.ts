import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { configsEqual, loadConfig, type FactoryConfig } from "./config.ts";
import type { CandidateRecord } from "./candidate.ts";
import {
  FactoryError,
  changedPaths,
  commitTree,
  commonDir,
  git,
  gitNul,
  gitRaw,
  isBacklogPath,
  mainWorktree,
  mergeBase,
  reportGitLocks,
  requireFullSha,
  resolveCommit,
  revList,
  treeEntries,
} from "./gitutil.ts";
import {
  findItemInTree,
  itemsInTree,
  setFrontmatter,
  unmetDependencies,
} from "./items.ts";
import { acquireLock } from "./lock.ts";
import { assertDifferentProviders, providerOf } from "./providers.ts";

function factoryDir(repo: string): string {
  return path.join(commonDir(repo), "factory");
}

function readRecord(repo: string, commit: string): CandidateRecord {
  const file = path.join(factoryDir(repo), "records", `${commit}.json`);
  if (!existsSync(file))
    throw new FactoryError(`no passing gate record for ${commit}`);
  let record: CandidateRecord;
  try {
    record = JSON.parse(readFileSync(file, "utf8")) as CandidateRecord;
  } catch {
    throw new FactoryError(`no passing gate record for ${commit}`);
  }
  if (record.commit !== commit)
    throw new FactoryError(`gate record sha does not match ${commit}`);
  return record;
}

function assertRecord(
  record: CandidateRecord,
  config: FactoryConfig,
  item: number,
): void {
  if (record.item !== item)
    throw new FactoryError(
      `gate record is for item ${record.item}, not item ${item}`,
    );
  if (!configsEqual({ gates: record.gates, artifacts: [] }, config)) {
    throw new FactoryError("gate config changed since the candidate was built");
  }
  if (record.results.length !== config.gates.length)
    throw new FactoryError("record does not cover every current gate");
  for (let i = 0; i < config.gates.length; i++) {
    const result = record.results[i];
    if (
      !result ||
      result.command !== config.gates[i] ||
      result.exitCode !== 0
    ) {
      throw new FactoryError(`record does not cover gate: ${config.gates[i]}`);
    }
  }
}

function assertPaths(
  repo: string,
  base: string,
  tip: string,
  backlogOnly: boolean,
  label: string,
): void {
  for (const commit of revList(repo, `${base}..${tip}`)) {
    for (const file of changedPaths(repo, commit)) {
      if (backlogOnly ? !isBacklogPath(file) : isBacklogPath(file)) {
        throw new FactoryError(
          `${label}: ${commit} touches ${JSON.stringify(file)}`,
        );
      }
    }
  }
}

function checkoutIssue(worktree: string): string | null {
  if (gitRaw(worktree, ["diff", "--quiet"]).status !== 0)
    return "tracked files differ";
  if (gitRaw(worktree, ["diff", "--cached", "--quiet"]).status !== 0)
    return "staged files differ";
  const untracked = gitNul(worktree, [
    "ls-files",
    "-z",
    "--others",
    "--exclude-standard",
  ]);
  if (untracked.length > 0) return `untracked file ${untracked[0]}`;
  return null;
}

function inspectHint(worktree: string, finish: string): string {
  return [
    `Inspect with: git -C ${worktree} status --short`,
    `git -C ${worktree} diff`,
    `git -C ${worktree} diff --cached`,
    `If the checkout has no edits of its own, finish with: ${finish}`,
  ].join("\n");
}

function assertCheckoutClean(repo: string, finish: string): void {
  const wt = mainWorktree(repo);
  if (!wt) return;
  const issue = checkoutIssue(wt);
  if (issue)
    throw new FactoryError(
      `main checkout is dirty (${issue}).\n${inspectHint(wt, finish)}`,
    );
}

function assertIgnoredSafe(
  worktree: string,
  main: string,
  finalCommit: string,
): void {
  const finalEntries = treeEntries(worktree, finalCommit);
  const mainEntries = treeEntries(worktree, main);
  for (const filePath of finalEntries.keys()) {
    if (mainEntries.has(filePath)) continue;
    if (!existsSync(path.join(worktree, filePath))) continue;
    if (gitRaw(worktree, ["check-ignore", "-q", "--", filePath]).status === 0) {
      throw new FactoryError(`ignored file would be overwritten: ${filePath}`);
    }
  }
}

function buildFinalCommit(
  repo: string,
  main: string,
  candidate: string,
  itemId: number,
  builder: string,
  verifier: string,
  gateFiles: string[],
): string {
  const indexFile = path.join(factoryDir(repo), `index-${process.pid}`);
  const env = { ...process.env, GIT_INDEX_FILE: indexFile };
  mkdirSync(factoryDir(repo), { recursive: true });
  try {
    git(repo, ["read-tree", candidate], { env });
    const candidateEntries = treeEntries(repo, candidate);
    const mainEntries = treeEntries(repo, main);
    for (const filePath of candidateEntries.keys()) {
      if (isBacklogPath(filePath))
        git(repo, ["update-index", "--force-remove", filePath], { env });
    }
    for (const [filePath, entry] of mainEntries) {
      if (!isBacklogPath(filePath)) continue;
      git(
        repo,
        [
          "update-index",
          "--add",
          "--cacheinfo",
          `${entry.mode},${entry.blob},${filePath}`,
        ],
        { env },
      );
    }
    const found = findItemInTree(repo, main, itemId);
    const updated = setFrontmatter(found.text, {
      state: "merged",
      builder,
      verifier,
      commit: candidate,
    });
    const blob = git(repo, ["hash-object", "-w", "--stdin"], {
      env,
      input: updated,
    }).trim();
    const mode = mainEntries.get(found.item.file)?.mode ?? "100644";
    git(
      repo,
      [
        "update-index",
        "--add",
        "--cacheinfo",
        `${mode},${blob},${found.item.file}`,
      ],
      { env },
    );
    const tree = git(repo, ["write-tree"], { env }).trim();
    const built = treeEntries(repo, tree);
    for (const filePath of new Set([
      ...built.keys(),
      ...candidateEntries.keys(),
    ])) {
      if (isBacklogPath(filePath)) continue;
      const left = built.get(filePath);
      const right = candidateEntries.get(filePath);
      if (
        !left ||
        !right ||
        left.mode !== right.mode ||
        left.blob !== right.blob
      ) {
        throw new FactoryError(
          `merge would change ${filePath} outside backlog`,
        );
      }
    }
    const lines = [
      `Merge item ${itemId}`,
      "",
      `Factory-Item: ${itemId}`,
      `Factory-Candidate: ${candidate}`,
      `Factory-Builder: ${builder}`,
      `Factory-Verifier: ${verifier}`,
    ];
    if (gateFiles.length > 0)
      lines.push(`Factory-Gate-Files: ${gateFiles.join(", ")}`);
    lines.push("");
    return commitTree(repo, tree, [main, candidate], lines.join("\n"));
  } finally {
    rmSync(indexFile, { force: true });
  }
}

function trailerValue(body: string, key: string): string | null {
  const match = new RegExp(`^${key}:\\s*(.*)$`, "m").exec(body);
  return match?.[1]?.trim() ?? null;
}

function findMergeCommit(
  repo: string,
  candidate: string,
  item: number,
  verifier: string,
): string | null {
  const log = gitRaw(repo, ["log", "-z", "--format=%H%x00%B", "main"]);
  if (log.status !== 0) return null;
  const parts = log.stdout.toString("utf8").split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const sha = parts[i]?.trim() ?? "";
    const body = parts[i + 1] ?? "";
    if (
      trailerValue(body, "Factory-Candidate") === candidate &&
      trailerValue(body, "Factory-Item") === String(item) &&
      trailerValue(body, "Factory-Verifier") === verifier
    ) {
      return sha;
    }
  }
  return null;
}

function moveMain(repo: string, finalCommit: string, previous: string): void {
  const wt = mainWorktree(repo);
  if (wt) {
    const result = gitRaw(wt, [
      "merge",
      "--ff-only",
      "--no-overwrite-ignore",
      finalCommit,
    ]);
    if (result.status !== 0)
      throw new FactoryError(
        result.stderr.trim() || "fast-forward of main failed",
      );
    return;
  }
  git(repo, ["update-ref", "refs/heads/main", finalCommit, previous]);
}

export function runMerge(args: {
  repo: string;
  commit: string;
  item: number;
  verifier: string;
  configPath: string | null;
}): void {
  requireFullSha(args.commit);
  providerOf(args.verifier);
  const config = loadConfig(args.repo, args.configPath);
  const dir = factoryDir(args.repo);
  mkdirSync(dir, { recursive: true });
  const release = acquireLock(dir, "state");
  try {
    const candidate = resolveCommit(args.repo, args.commit);
    if (candidate !== args.commit)
      throw new FactoryError("merge requires the full 40-character commit id");
    reportGitLocks(args.repo, mainWorktree(args.repo));

    const merged = findMergeCommit(
      args.repo,
      candidate,
      args.item,
      args.verifier,
    );
    if (merged) {
      const found = findItemInTree(args.repo, "main", args.item);
      if (found.item.state !== "merged" || found.item.commit !== candidate) {
        throw new FactoryError(
          `main already contains the merge for item ${args.item}, but the item file is ${found.item.state || "unset"} with commit ${found.item.commit || "(none)"}`,
        );
      }
      const main = resolveCommit(args.repo, "main");
      const wt = mainWorktree(args.repo);
      if (wt && checkoutIssue(wt)) {
        throw new FactoryError(
          `main is already at the merge ${main}, but the checkout is dirty.\n${inspectHint(wt, `git -C ${wt} merge --ff-only ${main}`)}`,
        );
      }
      console.log("already merged");
      console.log(`main ${main}`);
      console.log(`candidate ${candidate}`);
      return;
    }

    const record = readRecord(args.repo, candidate);
    assertRecord(record, config, args.item);
    providerOf(record.builder);
    assertDifferentProviders(record.builder, args.verifier);

    const main = resolveCommit(args.repo, "main");
    const items = itemsInTree(args.repo, main);
    const item = items.find((entry) => entry.id === args.item);
    if (!item) throw new FactoryError(`item ${args.item} not found in backlog`);
    if (item.state !== "active")
      throw new FactoryError(
        `item ${args.item} is ${item.state || "unset"}, not active`,
      );
    const unmet = unmetDependencies(item, items);
    if (unmet.length > 0)
      throw new FactoryError(
        `item ${args.item} depends on unmerged ${unmet.join(", ")}`,
      );

    const base = mergeBase(args.repo, main, candidate);
    assertPaths(
      args.repo,
      base,
      candidate,
      false,
      "candidate touches backlog/",
    );
    if (base !== main) assertPaths(args.repo, base, main, true, "stale base");

    assertCheckoutClean(args.repo, "rerun the same merge command");
    const finalCommit = buildFinalCommit(
      args.repo,
      main,
      candidate,
      args.item,
      record.builder,
      args.verifier,
      record.gateFiles ?? [],
    );
    const wt = mainWorktree(args.repo);
    if (wt) {
      const issue = checkoutIssue(wt);
      if (issue) {
        const staged = git(wt, ["write-tree"]).trim();
        const planned = git(args.repo, [
          "rev-parse",
          `${finalCommit}^{tree}`,
        ]).trim();
        const extra =
          staged === planned
            ? `the staged content equals the merge ${finalCommit} an interrupted run was making.\n`
            : "";
        throw new FactoryError(
          `main checkout is dirty (${issue}).\n${extra}${inspectHint(wt, `git -C ${wt} merge --ff-only ${finalCommit}`)}`,
        );
      }
      assertIgnoredSafe(wt, main, finalCommit);
    }
    moveMain(args.repo, finalCommit, main);
    console.log(`merged ${args.item}`);
    console.log(`main ${finalCommit}`);
    console.log(`candidate ${candidate}`);
  } finally {
    release();
  }
}
