import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  type Stats,
} from "node:fs";
import path from "node:path";
import {
  configsEqual,
  loadConfig,
  selectGates,
  type FactoryConfig,
} from "./config.ts";
import { branchPaths, type CandidateRecord } from "./candidate.ts";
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
  patchId,
  reportGitLocks,
  requireFullSha,
  resolveCommit,
  revList,
  shellQuote,
  splitNul,
  treeEntries,
  type TreeEntry,
} from "./gitutil.ts";
import {
  findItemInTree,
  readTreeItems,
  setFrontmatter,
  unmetDependencies,
  type Item,
} from "./items.ts";
import { acquireLock } from "./lock.ts";
import { assertDifferentProviders, providerOf } from "./providers.ts";

const ZERO_SHA = "0".repeat(40);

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
  repo: string,
  record: CandidateRecord,
  config: FactoryConfig,
  item: number,
): void {
  if (record.item !== item)
    throw new FactoryError(
      `gate record is for item ${record.item}, not item ${item}`,
    );
  const recorded = {
    gates: record.gates,
    gateFiles: record.configGateFiles ?? [],
    known: record.known,
    providers: record.providers,
  };
  if (!configsEqual(recorded, config)) {
    throw new FactoryError("gate config changed since the candidate was built");
  }
  // Worked out again here, so a record cannot say which gates were needed.
  const base = mergeBase(repo, resolveCommit(repo, "main"), record.commit);
  const { run } = selectGates(
    config,
    branchPaths(repo, base, record.commit),
    record.full === true || (record.gateFiles ?? []).length > 0,
  );
  if (record.results.length !== run.length)
    throw new FactoryError("record does not cover every current gate");
  for (let i = 0; i < run.length; i++) {
    const result = record.results[i];
    if (!result || result.command !== run[i] || result.exitCode !== 0) {
      throw new FactoryError(`record does not cover gate: ${run[i]}`);
    }
  }
}

function assertSamePatch(
  repo: string,
  main: string,
  reviewed: string,
  candidate: CandidateRecord,
): void {
  const commit = resolveCommit(repo, reviewed);
  const identity = patchId(repo, mergeBase(repo, main, commit), commit);
  const mine =
    candidate.patchId ??
    patchId(repo, mergeBase(repo, main, candidate.commit), candidate.commit);
  if (identity !== mine) {
    throw new FactoryError(
      `patch differs from the reviewed commit ${reviewed}; it needs a new review`,
    );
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
  const untracked = gitNul(worktree, [
    "ls-files",
    "-z",
    "--others",
    "--exclude-standard",
  ]);
  if (untracked.length > 0) return `untracked file ${untracked[0]}`;
  if (gitRaw(worktree, ["diff", "--cached", "--quiet"]).status !== 0)
    return "staged files differ";
  return null;
}

// Moving the ref is the merge. Updating the checkout comes after it and can
// always be redone. A two-way read-tree keeps local edits or refuses.
function syncCheckout(worktree: string, from: string, to: string): void {
  gitRaw(worktree, ["update-index", "-q", "--refresh"]);
  const result = gitRaw(worktree, ["read-tree", "-m", "-u", from, to]);
  if (result.status !== 0) throw staleCheckout(worktree, result.stderr.trim());
}

function staleCheckout(worktree: string, reason: string): FactoryError {
  const quoted = shellQuote(worktree);
  return new FactoryError(
    [
      `The merge is on main, but its checkout could not be brought up to date (${reason}).`,
      `Look first: git -C ${quoted} status; git -C ${quoted} diff main`,
      "Copy any edits of your own somewhere safe. The next command discards them.",
      `Then finish: git -C ${quoted} reset --hard main`,
    ].join("\n"),
  );
}

function lstatSafe(filePath: string): Stats | null {
  try {
    return lstatSync(filePath);
  } catch {
    return null;
  }
}

function assertIgnoredSafe(
  worktree: string,
  mainEntries: Map<string, TreeEntry>,
  finalEntries: Map<string, TreeEntry>,
): void {
  const suspects = new Set<string>();
  const checkedPrefixes = new Set<string>();
  for (const filePath of finalEntries.keys()) {
    if (mainEntries.has(filePath)) continue;
    const parts = filePath.split("/");
    let blocked = false;
    for (let i = 1; i < parts.length; i++) {
      const prefix = parts.slice(0, i).join("/");
      if (checkedPrefixes.has(prefix)) {
        if (suspects.has(prefix)) {
          blocked = true;
          break;
        }
        continue;
      }
      checkedPrefixes.add(prefix);
      if (mainEntries.has(prefix)) continue;
      const stat = lstatSafe(path.join(worktree, prefix));
      if (!stat) {
        blocked = true;
        break;
      }
      if (!stat.isDirectory()) {
        suspects.add(prefix);
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    if (lstatSafe(path.join(worktree, filePath))) suspects.add(filePath);
  }
  if (suspects.size === 0) return;
  const check = gitRaw(worktree, ["check-ignore", "-z", "--stdin"], {
    input: `${[...suspects].join("\0")}\0`,
  });
  if (check.status === 0) {
    const matched = splitNul(check.stdout);
    if (matched.length > 0) {
      throw new FactoryError(
        `ignored file would be overwritten: ${matched[0]}`,
      );
    }
  }
}

function buildFinalCommit(
  repo: string,
  main: string,
  mainEntries: Map<string, TreeEntry>,
  candidate: string,
  item: Item,
  itemText: string,
  builder: string,
  verifier: string,
  gateFiles: string[],
  reviewed: string | null,
): { commit: string; entries: Map<string, TreeEntry> } {
  const indexFile = path.join(factoryDir(repo), `index-${process.pid}`);
  const env = { ...process.env, GIT_INDEX_FILE: indexFile };
  mkdirSync(factoryDir(repo), { recursive: true });
  try {
    git(repo, ["read-tree", candidate], { env });
    const candidateEntries = treeEntries(repo, candidate);
    const updated = setFrontmatter(itemText, {
      state: "merged",
      builder,
      verifier,
      commit: candidate,
    });
    const blob = git(repo, ["hash-object", "-w", "--stdin"], {
      env,
      input: updated,
    }).trim();
    const indexOps: string[] = [];
    for (const filePath of candidateEntries.keys()) {
      if (isBacklogPath(filePath) && !mainEntries.has(filePath)) {
        indexOps.push(`0 ${ZERO_SHA}\t${filePath}`);
      }
    }
    for (const [filePath, entry] of mainEntries) {
      if (!isBacklogPath(filePath)) continue;
      const sha = filePath === item.file ? blob : entry.blob;
      indexOps.push(`${entry.mode} ${sha}\t${filePath}`);
    }
    if (indexOps.length > 0) {
      git(repo, ["update-index", "-z", "--index-info"], {
        env,
        input: `${indexOps.join("\0")}\0`,
      });
    }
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
      `Merge item ${item.id}`,
      "",
      `Factory-Item: ${item.id}`,
      `Factory-Candidate: ${candidate}`,
      `Factory-Builder: ${builder}`,
      `Factory-Verifier: ${verifier}`,
    ];
    if (gateFiles.length > 0)
      lines.push(`Factory-Gate-Files: ${gateFiles.join(", ")}`);
    if (reviewed) lines.push(`Factory-Reviewed: ${reviewed}`);
    lines.push("");
    const commit = commitTree(repo, tree, [main, candidate], lines.join("\n"));
    return { commit, entries: built };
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

/** Given as the verifier when the gates alone vouch for a change. */
const UNREVIEWED = "none";

export function runMerge(args: {
  repo: string;
  commit: string;
  item: number;
  verifier: string;
  configPath: string | null;
  reviewed: string | null;
}): void {
  requireFullSha(args.commit);
  if (args.reviewed) requireFullSha(args.reviewed);
  const config = loadConfig(args.repo, args.configPath);
  if (args.verifier !== UNREVIEWED) providerOf(args.verifier, config.providers);
  const dir = factoryDir(args.repo);
  mkdirSync(dir, { recursive: true });
  const release = acquireLock(dir, "state");
  try {
    const candidate = resolveCommit(args.repo, args.commit);
    if (candidate !== args.commit)
      throw new FactoryError("merge requires the full 40-character commit id");
    const wt = mainWorktree(args.repo);
    reportGitLocks(args.repo, wt);

    const merged = findMergeCommit(
      args.repo,
      candidate,
      args.item,
      args.verifier,
    );
    if (merged) {
      const main = resolveCommit(args.repo, "main");
      const mainEntries = treeEntries(args.repo, main);
      const found = findItemInTree(args.repo, main, args.item, mainEntries);
      if (found.item.state !== "merged" || found.item.commit !== candidate) {
        throw new FactoryError(
          `main already contains the merge for item ${args.item}, but the item file is ${found.item.state || "unset"} with commit ${found.item.commit || "(none)"}`,
        );
      }
      const issue = wt && checkoutIssue(wt);
      if (wt && issue) {
        // Killed after the ref moved and before the checkout did: the index
        // still holds the old main and nothing was edited, so finish the job.
        const old = `${merged}^1`;
        const untouched =
          main === merged &&
          issue === "staged files differ" &&
          gitRaw(wt, ["diff", "--cached", "--quiet", old]).status === 0;
        if (!untouched) throw staleCheckout(wt, issue);
        assertIgnoredSafe(wt, treeEntries(wt, old), mainEntries);
        syncCheckout(wt, old, merged);
      }
      console.log("already merged");
      console.log(`main ${main}`);
      console.log(`candidate ${candidate}`);
      return;
    }

    const record = readRecord(args.repo, candidate);
    assertRecord(args.repo, record, config, args.item);
    if (args.verifier !== UNREVIEWED)
      assertDifferentProviders(record.builder, args.verifier, config.providers);

    const main = resolveCommit(args.repo, "main");
    const reviewed = args.reviewed === candidate ? null : args.reviewed;
    if (reviewed) assertSamePatch(args.repo, main, reviewed, record);
    const mainEntries = treeEntries(args.repo, main);
    const { items, texts } = readTreeItems(args.repo, main, mainEntries);
    const item = items.find((entry) => entry.id === args.item);
    const itemText = item ? texts.get(item.file) : undefined;
    if (!item || itemText == null)
      throw new FactoryError(`item ${args.item} not found in backlog`);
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

    const { commit: finalCommit, entries: finalEntries } = buildFinalCommit(
      args.repo,
      main,
      mainEntries,
      candidate,
      item,
      itemText,
      record.builder,
      args.verifier,
      record.gateFiles ?? [],
      reviewed,
    );
    if (wt) {
      const issue = checkoutIssue(wt);
      if (issue)
        throw new FactoryError(
          `main checkout is dirty (${issue}). Nothing was changed. Commit or move that work, then rerun.`,
        );
      assertIgnoredSafe(wt, mainEntries, finalEntries);
    }
    git(args.repo, [
      "update-ref",
      "-m",
      `factory: merge item ${args.item}`,
      "refs/heads/main",
      finalCommit,
      main,
    ]);
    if (wt) syncCheckout(wt, main, finalCommit);
    console.log(`merged ${args.item}`);
    console.log(`main ${finalCommit}`);
    console.log(`candidate ${candidate}`);
  } finally {
    release();
  }
}
