import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
} from "node:fs";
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
  type TreeEntry,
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
  if (
    !configsEqual(
      { gates: record.gates, regenerate: record.regenerate, artifacts: [] },
      config,
    )
  ) {
    throw new FactoryError("gate config changed since the candidate was built");
  }
  if (record.results.length !== config.gates.length) {
    throw new FactoryError("record does not cover every current gate");
  }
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

function assertBacklogOnlySince(
  repo: string,
  base: string,
  tip: string,
  label: string,
): void {
  for (const commit of revList(repo, `${base}..${tip}`)) {
    for (const file of changedPaths(repo, commit)) {
      if (!isBacklogPath(file))
        throw new FactoryError(
          `${label}: ${commit} touches ${JSON.stringify(file)}`,
        );
    }
  }
}

function assertCandidateCleanOfBacklog(
  repo: string,
  base: string,
  candidate: string,
): void {
  for (const commit of revList(repo, `${base}..${candidate}`)) {
    for (const file of changedPaths(repo, commit)) {
      if (isBacklogPath(file))
        throw new FactoryError(`candidate touches backlog/: ${file}`);
    }
  }
}

function hashBlob(contents: Buffer): string {
  return createHash("sha1")
    .update(`blob ${contents.length}\0`)
    .update(contents)
    .digest("hex");
}

function worktreeEntry(root: string, filePath: string): TreeEntry | null {
  const full = path.join(root, filePath);
  let stat;
  try {
    stat = lstatSync(full);
  } catch {
    return null;
  }
  if (stat.isSymbolicLink()) {
    const target = Buffer.from(readlinkSync(full));
    return {
      mode: "120000",
      type: "blob",
      blob: hashBlob(target),
      path: filePath,
    };
  }
  if (!stat.isFile()) return null;
  const mode = stat.mode & 0o111 ? "100755" : "100644";
  return {
    mode,
    type: "blob",
    blob: hashBlob(readFileSync(full)),
    path: filePath,
  };
}

function indexEntries(worktree: string): Map<string, TreeEntry> {
  const rows = gitNul(worktree, ["ls-files", "-s", "-z"]);
  const map = new Map<string, TreeEntry>();
  for (const row of rows) {
    const tab = row.indexOf("\t");
    if (tab < 0) continue;
    const meta = row.slice(0, tab).split(" ");
    const filePath = row.slice(tab + 1);
    map.set(filePath, {
      mode: meta[0] ?? "",
      type: "blob",
      blob: meta[1] ?? "",
      path: filePath,
    });
  }
  return map;
}

function sameEntry(
  a: TreeEntry | null | undefined,
  b: TreeEntry | null | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.mode === b.mode && a.blob === b.blob;
}

function listUntracked(worktree: string, ignored: boolean): string[] {
  const args = ignored
    ? ["ls-files", "-z", "--others", "--ignored", "--exclude-standard"]
    : ["ls-files", "-z", "--others", "--exclude-standard"];
  return gitNul(worktree, args);
}

type Dirt = { path: string; safe: boolean };

function inspectCheckout(
  worktree: string,
  main: string,
  finalTree: Map<string, TreeEntry> | null,
): Dirt[] {
  const mainEntries = treeEntries(worktree, main);
  const index = indexEntries(worktree);
  const dirt: Dirt[] = [];
  const seen = new Set<string>();

  const consider = (
    filePath: string,
    actual: TreeEntry | null,
    expectedMain: TreeEntry | null,
  ) => {
    if (seen.has(filePath)) return;
    seen.add(filePath);
    if (
      sameEntry(actual, expectedMain) &&
      sameEntry(index.get(filePath) ?? null, expectedMain)
    )
      return;
    const expectedFinal = finalTree?.get(filePath) ?? null;
    const indexOk =
      sameEntry(index.get(filePath) ?? null, expectedMain) ||
      sameEntry(index.get(filePath) ?? null, expectedFinal);
    const workOk =
      sameEntry(actual, expectedMain) || sameEntry(actual, expectedFinal);
    dirt.push({
      path: filePath,
      safe: Boolean(finalTree) && indexOk && workOk,
    });
  };

  for (const [filePath, entry] of mainEntries) {
    consider(filePath, worktreeEntry(worktree, filePath), entry);
  }
  for (const filePath of index.keys()) {
    if (!mainEntries.has(filePath))
      consider(filePath, worktreeEntry(worktree, filePath), null);
  }
  for (const filePath of listUntracked(worktree, false)) {
    consider(
      filePath,
      worktreeEntry(worktree, filePath),
      mainEntries.get(filePath) ?? null,
    );
  }
  return dirt;
}

function assertIgnoredSafe(
  worktree: string,
  main: string,
  finalCommit: string,
): void {
  const finalEntries = treeEntries(worktree, finalCommit);
  const mainEntries = treeEntries(worktree, main);
  const index = indexEntries(worktree);
  for (const [filePath, incoming] of finalEntries) {
    if (sameEntry(incoming, mainEntries.get(filePath) ?? null)) continue;
    if (index.has(filePath) || mainEntries.has(filePath)) continue;
    if (!existsSync(path.join(worktree, filePath))) continue;
    if (gitRaw(worktree, ["check-ignore", "-q", "--", filePath]).status === 0) {
      throw new FactoryError(`ignored file would be overwritten: ${filePath}`);
    }
  }
}

function recoverCheckout(worktree: string, main: string): void {
  git(worktree, ["checkout", "-f", "main"]);
  const mainEntries = treeEntries(worktree, main);
  for (const filePath of listUntracked(worktree, false)) {
    if (!mainEntries.has(filePath))
      rmSync(path.join(worktree, filePath), { force: true });
  }
}

function assertCheckoutReady(
  repo: string,
  main: string,
  finalCommit: string | null,
  recovering: boolean,
): void {
  const wt = mainWorktree(repo);
  if (!wt) return;
  const finalTree = finalCommit ? treeEntries(repo, finalCommit) : null;
  const dirt = inspectCheckout(wt, main, recovering ? finalTree : null);
  const unsafe = dirt.filter((entry) => !entry.safe);
  if (unsafe.length > 0)
    throw new FactoryError(`main checkout is dirty: ${unsafe[0]?.path ?? wt}`);
  if (finalCommit) assertIgnoredSafe(wt, main, finalCommit);
  if (dirt.length > 0) recoverCheckout(wt, main);
}

function buildFinalCommit(
  repo: string,
  main: string,
  candidate: string,
  itemId: number,
  builder: string,
  verifier: string,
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
    const cand = treeEntries(repo, candidate);
    const paths = new Set([...built.keys(), ...cand.keys()]);
    for (const filePath of paths) {
      if (isBacklogPath(filePath)) continue;
      if (!sameEntry(built.get(filePath), cand.get(filePath))) {
        throw new FactoryError(
          `merge would change ${filePath} outside backlog`,
        );
      }
    }
    const message = [
      `Merge item ${itemId}`,
      "",
      `Factory-Item: ${itemId}`,
      `Factory-Candidate: ${candidate}`,
      `Factory-Builder: ${builder}`,
      `Factory-Verifier: ${verifier}`,
      "",
    ].join("\n");
    return commitTree(repo, tree, [main, candidate], message);
  } finally {
    rmSync(indexFile, { force: true });
  }
}

function trailerValue(body: string, key: string): string | null {
  const match = new RegExp(`^${key}:\\s*(.*)$`, "m").exec(body);
  return match?.[1]?.trim() ?? null;
}

function alreadyMerged(
  repo: string,
  candidate: string,
  item: number,
  verifier: string,
): boolean {
  const log = gitRaw(repo, ["log", "-z", "--format=%B", "main"]);
  if (log.status !== 0) return false;
  const bodies = log.stdout.toString("utf8").split("\0");
  for (const body of bodies) {
    if (
      trailerValue(body, "Factory-Candidate") === candidate &&
      trailerValue(body, "Factory-Item") === String(item) &&
      trailerValue(body, "Factory-Verifier") === verifier
    ) {
      return true;
    }
  }
  return false;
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
    if (result.status !== 0) {
      throw new FactoryError(
        result.stderr.trim() || "fast-forward of main failed",
      );
    }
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
  const release = acquireLock(dir, "merge");
  try {
    const candidate = resolveCommit(args.repo, args.commit);
    if (candidate !== args.commit)
      throw new FactoryError("merge requires the full 40-character commit id");
    reportGitLocks(args.repo, mainWorktree(args.repo));

    if (alreadyMerged(args.repo, candidate, args.item, args.verifier)) {
      const main = resolveCommit(args.repo, "main");
      assertCheckoutReady(args.repo, main, main, true);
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
    assertCandidateCleanOfBacklog(args.repo, base, candidate);
    if (base !== main)
      assertBacklogOnlySince(args.repo, base, main, "stale base");
    if (
      gitRaw(args.repo, ["merge-base", "--is-ancestor", main, candidate])
        .status !== 0 &&
      base === main
    ) {
      throw new FactoryError(`commit ${candidate} does not descend from main`);
    }

    assertCheckoutReady(args.repo, main, null, false);
    const finalCommit = buildFinalCommit(
      args.repo,
      main,
      candidate,
      args.item,
      record.builder,
      args.verifier,
    );
    assertCheckoutReady(args.repo, main, finalCommit, true);
    moveMain(args.repo, finalCommit, main);
    console.log(`merged ${args.item}`);
    console.log(`main ${finalCommit}`);
    console.log(`candidate ${candidate}`);
  } finally {
    release();
  }
}
