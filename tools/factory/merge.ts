import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadConfig } from "./config.ts";
import {
  FactoryError,
  blobId,
  commitFiles,
  commitTree,
  commonDir,
  git,
  gitRaw,
  isAncestor,
  listTree,
  mainWorktree,
  mergeBase,
  resolveCommit,
  revList,
  showFile,
  treeOf,
} from "./gitutil.ts";
import { findItemInTree, itemsInTree, setFrontmatter, unmetDependencies } from "./items.ts";
import { acquireLock, writeAtomic } from "./lock.ts";
import { assertDifferentProviders, providerOf } from "./providers.ts";
import type { CandidateRecord } from "./candidate.ts";

export type MergeArgs = {
  repo: string;
  commit: string;
  item: number;
  verifier: string;
  configPath: string;
};

type Journal = {
  candidate: string;
  item: number;
  verifier: string;
  builder: string;
  previousMain: string;
  integration: string;
  bookkeeping: string;
};

function factoryDir(repo: string): string {
  return path.join(commonDir(repo), "factory");
}

function journalPath(repo: string): string {
  return path.join(factoryDir(repo), "merge.json");
}

function recordPath(repo: string, commit: string): string {
  return path.join(factoryDir(repo), "records", `${commit}.json`);
}

function pauseAfter(phase: string): void {
  const want = process.env.FACTORY_PAUSE_AFTER;
  if (!want) return;
  if (!want.split(",").includes(phase)) return;
  const marker = process.env.FACTORY_PAUSE_MARKER;
  if (marker) writeAtomic(marker, `${phase}\n`);
  const buf = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(buf, 0, 0, 120_000);
  throw new FactoryError(`pause expired at ${phase}`);
}

function readRecord(repo: string, commit: string): CandidateRecord {
  const file = recordPath(repo, commit);
  if (!existsSync(file)) {
    throw new FactoryError(`no passing gate record for ${commit}`);
  }
  let parsed: CandidateRecord;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8")) as CandidateRecord;
  } catch {
    throw new FactoryError(`no passing gate record for ${commit}`);
  }
  if (parsed.commit !== commit) {
    throw new FactoryError(`no passing gate record for ${commit}`);
  }
  return parsed;
}

function assertGatesCovered(record: CandidateRecord, gates: string[]): void {
  for (const command of gates) {
    const hit = record.gates.find((gate) => gate.command === command);
    if (!hit || hit.exitCode !== 0) {
      throw new FactoryError(`record does not cover gate: ${command}`);
    }
  }
  if (record.gates.some((gate) => gate.exitCode !== 0)) {
    throw new FactoryError(`no passing gate record for ${record.commit}`);
  }
}

function isBacklogOnly(files: string[]): boolean {
  return files.every((file) => file.startsWith("backlog/"));
}

function assertInterveningBacklogOnly(repo: string, base: string, main: string): string[] {
  const commits = revList(repo, `${base}..${main}`);
  for (const commit of commits) {
    const files = commitFiles(repo, commit);
    if (!isBacklogOnly(files)) {
      const bad = files.find((file) => !file.startsWith("backlog/")) ?? "(none)";
      throw new FactoryError(`stale base: ${commit} touches ${bad}`);
    }
  }
  return commits;
}

function indexTree(worktree: string): string {
  return git(worktree, ["write-tree"]).trim();
}

function worktreeDirtyAgainstIndex(worktree: string): boolean {
  const unstaged = gitRaw(worktree, ["diff", "--quiet"]);
  if (unstaged.status !== 0) return true;
  const untracked = git(worktree, ["ls-files", "--others", "--exclude-standard"]).trim();
  return untracked.length > 0;
}

function checkoutMatches(worktree: string, commit: string): boolean {
  if (worktreeDirtyAgainstIndex(worktree)) return false;
  return indexTree(worktree) === treeOf(worktree, commit);
}

function assertMainClean(repo: string): void {
  const wt = mainWorktree(repo);
  if (!wt) return;
  const status = git(wt.path, ["status", "--porcelain"]).trim();
  if (status) {
    throw new FactoryError(`main checkout is dirty: ${wt.path}`);
  }
}

function treeBelongsToHistory(repo: string, main: string, tree: string): boolean {
  if (treeOf(repo, main) === tree) return true;
  for (const commit of revList(repo, main)) {
    if (treeOf(repo, commit) === tree) return true;
  }
  return false;
}

function safeReset(repo: string, target: string, allowedTrees: string[]): void {
  const wt = mainWorktree(repo);
  if (!wt) return;
  if (checkoutMatches(wt.path, target)) return;
  if (worktreeDirtyAgainstIndex(wt.path)) {
    throw new FactoryError(`main checkout is dirty: ${wt.path}`);
  }
  const currentIndex = indexTree(wt.path);
  const allowed =
    allowedTrees.includes(currentIndex) ||
    currentIndex === treeOf(repo, target) ||
    treeBelongsToHistory(repo, target, currentIndex);
  if (!allowed) {
    throw new FactoryError(`main checkout is dirty: ${wt.path}`);
  }
  git(wt.path, ["reset", "--hard", target]);
}

function mergeFileContents(base: string, main: string, candidate: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-mergefile-"));
  try {
    const current = path.join(dir, "current");
    const baseFile = path.join(dir, "base");
    const other = path.join(dir, "other");
    writeFileSync(current, main);
    writeFileSync(baseFile, base);
    writeFileSync(other, candidate);
    const result = spawnSync("git", ["merge-file", "-p", current, baseFile, other], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.status !== 0) {
      throw new FactoryError("backlog conflict while combining main with the candidate");
    }
    return result.stdout ?? "";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function updateIndexFile(
  repo: string,
  indexFile: string,
  filePath: string,
  contents: string | null,
): void {
  const env = { ...process.env, GIT_INDEX_FILE: indexFile };
  if (contents == null) {
    git(repo, ["update-index", "--force-remove", filePath], { env });
    return;
  }
  const blob = git(repo, ["hash-object", "-w", "--stdin"], { env, input: contents }).trim();
  git(repo, ["update-index", "--add", "--cacheinfo", `100644,${blob},${filePath}`], { env });
}

function buildIntegrationTree(repo: string, base: string, main: string, candidate: string): string {
  const indexFile = path.join(factoryDir(repo), `index-${process.pid}`);
  const env = { ...process.env, GIT_INDEX_FILE: indexFile };
  try {
    git(repo, ["read-tree", candidate], { env });
    const paths = new Set<string>();
    for (const treeish of [base, main, candidate]) {
      for (const file of listTree(repo, treeish)) {
        if (file.startsWith("backlog/")) paths.add(file);
      }
    }
    for (const file of paths) {
      const baseBlob = blobId(repo, base, file);
      const mainBlob = blobId(repo, main, file);
      const candBlob = blobId(repo, candidate, file);
      if (mainBlob === candBlob) continue;
      if (mainBlob === baseBlob) {
        // Only the candidate changed this path; the index already has that version.
        continue;
      }
      if (candBlob === baseBlob) {
        const contents = mainBlob == null ? null : showFile(repo, main, file);
        updateIndexFile(repo, indexFile, file, contents);
        continue;
      }
      if (mainBlob == null || candBlob == null) {
        throw new FactoryError(`backlog conflict on ${file}`);
      }
      const merged = mergeFileContents(
        showFile(repo, base, file) ?? "",
        showFile(repo, main, file) ?? "",
        showFile(repo, candidate, file) ?? "",
      );
      updateIndexFile(repo, indexFile, file, merged);
    }
    const tree = git(repo, ["write-tree"], { env }).trim();
    const candTree = treeOf(repo, candidate);
    const diff = git(repo, ["diff-tree", "-r", "--name-only", candTree, tree]).trim();
    if (diff) {
      for (const file of diff.split("\n")) {
        if (file && !file.startsWith("backlog/")) {
          throw new FactoryError(`merge would change ${file} outside backlog`);
        }
      }
    }
    return tree;
  } finally {
    rmSync(indexFile, { force: true });
  }
}

function candidateDate(repo: string, candidate: string): string {
  return git(repo, ["log", "-1", "--format=%cI", candidate]).trim();
}

function computeIntegration(repo: string, main: string, candidate: string): string {
  const base = mergeBase(repo, main, candidate);
  const intervening = assertInterveningBacklogOnly(repo, base, main);
  if (intervening.length === 0) {
    if (!isAncestor(repo, main, candidate)) {
      throw new FactoryError(`commit ${candidate} does not descend from main`);
    }
    return candidate;
  }
  if (!isAncestor(repo, base, candidate)) {
    throw new FactoryError(`commit ${candidate} does not descend from main`);
  }
  const tree = buildIntegrationTree(repo, base, main, candidate);
  return commitTree(
    repo,
    tree,
    [main, candidate],
    `Merge candidate ${candidate} for review.`,
    candidateDate(repo, candidate),
  );
}

function computeBookkeeping(
  repo: string,
  integration: string,
  itemId: number,
  builder: string,
  verifier: string,
  candidate: string,
): string {
  const found = findItemInTree(repo, integration, itemId);
  const updated = setFrontmatter(found.text, {
    state: "merged",
    builder,
    verifier,
    commit: candidate,
  });
  if (updated === found.text) return integration;

  const indexFile = path.join(factoryDir(repo), `book-index-${process.pid}`);
  const env = { ...process.env, GIT_INDEX_FILE: indexFile };
  try {
    git(repo, ["read-tree", integration], { env });
    updateIndexFile(repo, indexFile, found.item.file, updated);
    const tree = git(repo, ["write-tree"], { env }).trim();
    const diff = git(repo, ["diff-tree", "-r", "--name-only", treeOf(repo, integration), tree]).trim();
    for (const file of diff ? diff.split("\n") : []) {
      if (file && !file.startsWith("backlog/")) {
        throw new FactoryError(`bookkeeping would change ${file}`);
      }
    }
    return commitTree(
      repo,
      tree,
      [integration],
      `Record item ${itemId} as merged.`,
      candidateDate(repo, candidate),
    );
  } finally {
    rmSync(indexFile, { force: true });
  }
}

function readJournal(repo: string): Journal | null {
  const file = journalPath(repo);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Journal;
  } catch {
    throw new FactoryError("merge journal is unreadable; rerun the unfinished merge");
  }
}

function journalFinished(repo: string, journal: Journal): boolean {
  const main = resolveCommit(repo, "main");
  return main === journal.bookkeeping || main === journal.integration;
}

function alreadyMerged(
  repo: string,
  candidate: string,
  itemId: number,
  builder: string,
  verifier: string,
): boolean {
  const main = resolveCommit(repo, "main");
  let found;
  try {
    found = findItemInTree(repo, main, itemId);
  } catch {
    return false;
  }
  if (
    found.item.state !== "merged" ||
    found.item.builder !== builder ||
    found.item.verifier !== verifier ||
    found.item.commit !== candidate
  ) {
    return false;
  }
  if (isAncestor(repo, candidate, main)) {
    const after = revList(repo, `${candidate}..${main}`);
    return after.every((commit) => isBacklogOnly(commitFiles(repo, commit)));
  }
  const merges = git(repo, ["rev-list", "--merges", "--parents", main]).trim();
  if (!merges) return false;
  for (const line of merges.split("\n")) {
    const parts = line.split(" ");
    if (parts[2] === candidate && isAncestor(repo, parts[0], main)) {
      const after = revList(repo, `${parts[0]}..${main}`);
      if (after.every((commit) => isBacklogOnly(commitFiles(repo, commit)))) return true;
    }
  }
  return false;
}

function moveMain(repo: string, next: string, expected: string): void {
  if (resolveCommit(repo, "main") === next) return;
  git(repo, ["update-ref", "refs/heads/main", next, expected]);
}

function assertItemReady(repo: string, treeish: string, itemId: number): void {
  const items = itemsInTree(repo, treeish);
  const item = items.find((entry) => entry.id === itemId);
  if (!item) throw new FactoryError(`item ${itemId} not found in backlog`);
  const unmet = unmetDependencies(item, items);
  if (unmet.length > 0) {
    throw new FactoryError(`item ${itemId} depends on unmerged ${unmet.join(", ")}`);
  }
}

export function runMerge(args: MergeArgs): void {
  const candidate = resolveCommit(args.repo, args.commit);
  providerOf(args.verifier);
  const config = loadConfig(args.configPath);
  const dir = factoryDir(args.repo);
  mkdirSync(dir, { recursive: true });

  const release = acquireLock(dir);
  try {
    const existing = readJournal(args.repo);
    if (existing) {
      const same =
        existing.candidate === candidate &&
        existing.item === args.item &&
        existing.verifier === args.verifier;
      if (!same && !journalFinished(args.repo, existing)) {
        throw new FactoryError(
          `unfinished merge of item ${existing.item} commit ${existing.candidate}; rerun that merge`,
        );
      }
      if (!same && journalFinished(args.repo, existing)) {
        rmSync(journalPath(args.repo), { force: true });
      }
    }

    const record = readRecord(args.repo, candidate);
    if (record.item !== args.item) {
      throw new FactoryError(`gate record is for item ${record.item}, not item ${args.item}`);
    }
    assertGatesCovered(record, config.gates);
    providerOf(record.builder);
    assertDifferentProviders(record.builder, args.verifier);

    if (alreadyMerged(args.repo, candidate, args.item, record.builder, args.verifier)) {
      const main = resolveCommit(args.repo, "main");
      safeReset(args.repo, main, [treeOf(args.repo, main)]);
      rmSync(journalPath(args.repo), { force: true });
      console.log("already merged");
      console.log(`main ${main}`);
      console.log(`candidate ${candidate}`);
      return;
    }

    let journal = readJournal(args.repo);
    const mainAtStart = resolveCommit(args.repo, "main");
    const journalMatches =
      journal &&
      journal.candidate === candidate &&
      journal.item === args.item &&
      journal.verifier === args.verifier;
    // If the ref never moved, rebuild the plan. Main may have gained backlog
    // commits while a killed merge was waiting to be rerun.
    if (
      !journalMatches ||
      (journal &&
        mainAtStart !== journal.integration &&
        mainAtStart !== journal.bookkeeping &&
        mainAtStart !== journal.previousMain)
    ) {
      if (
        journalMatches &&
        journal &&
        mainAtStart !== journal.previousMain &&
        mainAtStart !== journal.integration &&
        mainAtStart !== journal.bookkeeping
      ) {
        throw new FactoryError("main moved during merge; rerun merge");
      }
      journal = null;
    }
    if (!journal) {
      const main = resolveCommit(args.repo, "main");
      assertItemReady(args.repo, main, args.item);
      const integration = computeIntegration(args.repo, main, candidate);
      const bookkeeping = computeBookkeeping(
        args.repo,
        integration,
        args.item,
        record.builder,
        args.verifier,
        candidate,
      );
      journal = {
        candidate,
        item: args.item,
        verifier: args.verifier,
        builder: record.builder,
        previousMain: main,
        integration,
        bookkeeping,
      };
      writeAtomic(journalPath(args.repo), `${JSON.stringify(journal, null, 2)}\n`);
    }

    const mainNow = resolveCommit(args.repo, "main");
    if (mainNow === journal.previousMain) {
      assertMainClean(args.repo);
    }

    pauseAfter("before-ref");

    if (mainNow === journal.previousMain && journal.integration !== journal.previousMain) {
      moveMain(args.repo, journal.integration, journal.previousMain);
    } else if (
      mainNow !== journal.previousMain &&
      mainNow !== journal.integration &&
      mainNow !== journal.bookkeeping
    ) {
      throw new FactoryError("main moved during merge; rerun merge");
    }

    pauseAfter("after-ref");

    const afterRef = resolveCommit(args.repo, "main");
    if (afterRef === journal.integration || afterRef === journal.previousMain) {
      safeReset(args.repo, journal.integration, [
        treeOf(args.repo, journal.previousMain),
        treeOf(args.repo, journal.integration),
      ]);
    }

    pauseAfter("before-bookkeeping");

    if (resolveCommit(args.repo, "main") === journal.integration) {
      if (journal.bookkeeping !== journal.integration) {
        moveMain(args.repo, journal.bookkeeping, journal.integration);
      }
    }

    const finalMain = resolveCommit(args.repo, "main");
    if (finalMain !== journal.bookkeeping && finalMain !== journal.integration) {
      throw new FactoryError("main is not at the merge result; rerun merge");
    }
    safeReset(args.repo, finalMain, [
      treeOf(args.repo, journal.previousMain),
      treeOf(args.repo, journal.integration),
      treeOf(args.repo, journal.bookkeeping),
    ]);

    rmSync(journalPath(args.repo), { force: true });
    console.log(`merged ${args.item}`);
    console.log(`main ${finalMain}`);
    console.log(`candidate ${candidate}`);
  } finally {
    release();
  }
}
