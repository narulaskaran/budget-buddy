import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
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
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "cli.ts");
const NODE = process.execPath;
const temps: string[] = [];
const children: ChildProcess[] = [];

after(() => {
  for (const child of children) {
    if (child.pid && child.exitCode === null) {
      try {
        process.kill(child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
  }
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

function writeItem(
  repo: string,
  id: number,
  fields: { title: string; state: string; depends: string; body?: string },
): void {
  const file = path.join(repo, "backlog", `${String(id).padStart(3, "0")}-item.md`);
  const text = [
    "---",
    `id: ${id}`,
    `title: ${fields.title}`,
    `state: ${fields.state}`,
    `depends: ${fields.depends}`,
    "builder:",
    "verifier:",
    "commit:",
    "---",
    "",
    fields.body ?? `Item ${id}.`,
    "",
  ].join("\n");
  writeFileSync(file, text);
}

function initRepo(): string {
  const repo = tempDir("factory-repo-");
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.name", "Factory Test"]);
  git(repo, ["config", "user.email", "factory-test@example.com"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  const hooks = path.join(repo, ".git", "empty-hooks");
  mkdirSync(hooks);
  git(repo, ["config", "core.hooksPath", hooks]);
  mkdirSync(path.join(repo, "backlog"));
  writeFileSync(path.join(repo, "README.md"), "seed\n");
  writeItem(repo, 1, { title: "Scaffold", state: "merged", depends: "[]" });
  writeItem(repo, 2, { title: "Factory CLI", state: "active", depends: "[]" });
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "init"]);
  return repo;
}

function commitFile(repo: string, file: string, contents: string, message: string): void {
  const full = path.join(repo, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, contents);
  git(repo, ["add", file]);
  git(repo, ["commit", "-m", message]);
}

function makeBranch(repo: string, branch = "item/002-factory"): void {
  git(repo, ["checkout", "-b", branch]);
  commitFile(repo, "feature.txt", "feature\n", "add feature");
  git(repo, ["checkout", "main"]);
}

function writeConfig(
  gates: string[],
  regenerate: string | null = null,
): string {
  const file = path.join(tempDir("factory-config-"), "gates.json");
  writeFileSync(file, `${JSON.stringify({ gates, regenerate, artifacts: [] }, null, 2)}\n`);
  return file;
}

const PASS = 'node -e "process.exit(0)"';
const FAIL = 'node -e "process.exit(1)"';
const REGEN =
  'node -e "require(\'fs\').writeFileSync(\'generated.txt\',\'generated\\n\')"';

function runCli(
  repo: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(NODE, [CLI, ...args], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function candidateSha(stdout: string): string {
  const match = /^candidate ([0-9a-f]{40})$/m.exec(stdout);
  assert.ok(match, `candidate sha missing in:\n${stdout}`);
  return match[1];
}

function prepareCandidate(repo: string, config: string, builder = "grok-4.7"): string {
  const result = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    builder,
    "--item",
    "2",
    "--config",
    config,
  ]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return candidateSha(result.stdout);
}

function mergeArgs(sha: string, config: string, verifier = "claude-sonnet-5.6"): string[] {
  return ["merge", sha, "--item", "2", "--verifier", verifier, "--config", config];
}

function commonFactory(repo: string): string {
  const common = git(repo, ["rev-parse", "--git-common-dir"]).trim();
  return path.join(path.resolve(repo, common), "factory");
}

function waitForExit(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve(child.exitCode);
      return;
    }
    child.on("exit", (code) => resolve(code));
  });
}

async function waitForMarker(child: ChildProcess, marker: string, phase: string): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 15_000) {
    if (child.exitCode !== null) {
      throw new Error(`merge exited before pause ${phase} with code ${child.exitCode}`);
    }
    if (existsSync(marker) && readFileSync(marker, "utf8").includes(phase)) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`timed out waiting for pause ${phase}`);
}

function spawnMerge(
  repo: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
): ChildProcess {
  const child = spawn(NODE, [CLI, ...args], {
    cwd: repo,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  return child;
}

test("status groups ready, active, blocked, parked and merged items", () => {
  const repo = initRepo();
  writeItem(repo, 3, { title: "Ready item", state: "ready", depends: "[1]" });
  writeItem(repo, 4, { title: "Blocked item", state: "ready", depends: "[3]" });
  writeItem(repo, 5, { title: "Parked item", state: "parked", depends: "[]" });
  git(repo, ["add", "backlog"]);
  git(repo, ["commit", "-m", "more items"]);

  const result = runCli(repo, ["status"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /# ready\n3 Ready item/);
  assert.match(result.stdout, /# active\n2 Factory CLI/);
  assert.match(result.stdout, /# blocked\n4 Blocked item needs 3/);
  assert.match(result.stdout, /# parked\n5 Parked item/);
  assert.match(result.stdout, /# merged\n1 Scaffold/);
});

test("passing end-to-end candidate and merge", () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS], REGEN);
  const extra = path.join(tempDir("factory-wt-"), "other");
  git(repo, ["worktree", "add", extra, "-b", "side", "main"]);

  const candidate = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
    "--config",
    config,
  ]);
  assert.equal(candidate.status, 0, candidate.stderr);
  const sha = candidateSha(candidate.stdout);
  assert.match(candidate.stdout, /^logs /m);
  assert.match(candidate.stdout, /^artifacts /m);
  assert.equal(git(repo, ["rev-parse", `${sha}:feature.txt`]).trim() !== "", true);
  assert.equal(git(repo, ["show", `${sha}:generated.txt`]), "generated\n");
  assert.equal(git(repo, ["rev-parse", "main"]).trim() !== sha, true);

  const record = JSON.parse(
    readFileSync(path.join(commonFactory(repo), "records", `${sha}.json`), "utf8"),
  ) as { commit: string; builder: string; item: number };
  assert.equal(record.commit, sha);
  assert.equal(record.builder, "grok-4.7");
  assert.equal(record.item, 2);

  const merged = runCli(repo, mergeArgs(sha, config));
  assert.equal(merged.status, 0, merged.stderr);
  assert.equal(readFileSync(path.join(repo, "feature.txt"), "utf8"), "feature\n");
  assert.equal(readFileSync(path.join(repo, "generated.txt"), "utf8"), "generated\n");
  const item = readFileSync(path.join(repo, "backlog", "002-item.md"), "utf8");
  assert.match(item, /^state: merged$/m);
  assert.match(item, /^builder: grok-4.7$/m);
  assert.match(item, /^verifier: claude-sonnet-5.6$/m);
  assert.match(item, new RegExp(`^commit: ${sha}$`, "m"));

  const bookkeepingFiles = git(repo, [
    "diff-tree",
    "--no-commit-id",
    "--name-only",
    "-r",
    "HEAD",
  ])
    .trim()
    .split("\n");
  assert.ok(bookkeepingFiles.every((file) => file.startsWith("backlog/")));

  const again = runCli(repo, mergeArgs(sha, config));
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /already merged/);
  assert.equal(git(repo, ["rev-parse", "HEAD"]).trim(), git(repo, ["rev-parse", "main"]).trim());

  const status = runCli(repo, ["status"]);
  assert.match(status.stdout, /# merged\n1 Scaffold\n2 Factory CLI/);

  git(repo, ["worktree", "remove", "--force", extra]);
});

test("failing gate exits non-zero and leaves no record merge accepts", () => {
  const repo = initRepo();
  makeBranch(repo);
  const mainBefore = git(repo, ["rev-parse", "main"]).trim();
  const branchBefore = git(repo, ["rev-parse", "item/002-factory"]).trim();
  const config = writeConfig( [FAIL]);

  const result = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
    "--config",
    config,
  ]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /gate failed/);
  assert.equal(git(repo, ["rev-parse", "main"]).trim(), mainBefore);
  assert.equal(git(repo, ["rev-parse", "item/002-factory"]).trim(), branchBefore);
  assert.equal(git(repo, ["worktree", "list"]).trim().split("\n").length, 1);

  const recordsDir = path.join(commonFactory(repo), "records");
  const records = existsSync(recordsDir)
    ? spawnSync("ls", [recordsDir], { encoding: "utf8" }).stdout.trim()
    : "";
  assert.equal(records, "");

  const merged = runCli(repo, mergeArgs(branchBefore, config));
  assert.notEqual(merged.status, 0);
  assert.match(merged.stderr, /no passing gate record/);
  assert.equal(git(repo, ["rev-parse", "main"]).trim(), mainBefore);
});

test("rebase conflict leaves main, the branch and worktrees sane", () => {
  const repo = initRepo();
  makeBranch(repo);
  commitFile(repo, "feature.txt", "main change\n", "main edits feature");
  git(repo, ["checkout", "item/002-factory"]);
  commitFile(repo, "feature.txt", "branch change\n", "branch edits feature");
  git(repo, ["checkout", "main"]);
  const mainBefore = git(repo, ["rev-parse", "main"]).trim();
  const branchBefore = git(repo, ["rev-parse", "item/002-factory"]).trim();
  const config = writeConfig( [PASS]);

  const result = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
    "--config",
    config,
  ]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /rebase onto main conflicted/);
  assert.equal(git(repo, ["rev-parse", "main"]).trim(), mainBefore);
  assert.equal(git(repo, ["rev-parse", "item/002-factory"]).trim(), branchBefore);
  assert.equal(readFileSync(path.join(repo, "feature.txt"), "utf8"), "main change\n");
  assert.equal(git(repo, ["worktree", "list"]).trim().split("\n").length, 1);
});

test("stale base is refused", () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS]);
  const sha = prepareCandidate(repo, config);
  const mainBefore = git(repo, ["rev-parse", "main"]).trim();
  commitFile(repo, "other.txt", "moved\n", "main moved");

  const merged = runCli(repo, mergeArgs(sha, config));
  assert.notEqual(merged.status, 0);
  assert.match(merged.stderr, /stale base/);
  assert.equal(git(repo, ["rev-parse", "main"]).trim() !== sha, true);
  assert.equal(existsSync(path.join(repo, "feature.txt")), false);
  assert.notEqual(git(repo, ["rev-parse", "main"]).trim(), mainBefore);
});

test("wrong commit is refused", () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS]);
  prepareCandidate(repo, config);
  const main = git(repo, ["rev-parse", "main"]).trim();

  const merged = runCli(repo, mergeArgs(main, config));
  assert.notEqual(merged.status, 0);
  assert.match(merged.stderr, /no passing gate record/);
  assert.equal(git(repo, ["rev-parse", "main"]).trim(), main);
});

test("same-provider verifier is refused", () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS]);
  const sha = prepareCandidate(repo, config, "claude-sonnet-5.6");
  const main = git(repo, ["rev-parse", "main"]).trim();

  const merged = runCli(repo, mergeArgs(sha, config, "claude-opus-5.6"));
  assert.notEqual(merged.status, 0);
  assert.match(merged.stderr, /same provider/);
  assert.equal(git(repo, ["rev-parse", "main"]).trim(), main);
});

test("unknown model is refused", () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS]);

  const badBuilder = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "llama-3",
    "--item",
    "2",
    "--config",
    config,
  ]);
  assert.notEqual(badBuilder.status, 0);
  assert.match(badBuilder.stderr, /unknown model/);

  const sha = prepareCandidate(repo, config);
  const merged = runCli(repo, mergeArgs(sha, config, "llama-3"));
  assert.notEqual(merged.status, 0);
  assert.match(merged.stderr, /unknown model/);
  assert.equal(existsSync(path.join(repo, "feature.txt")), false);
});

test("dirty main checkout is refused", () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS]);
  const sha = prepareCandidate(repo, config);
  const main = git(repo, ["rev-parse", "main"]).trim();
  writeFileSync(path.join(repo, "README.md"), "dirty\n");

  const merged = runCli(repo, mergeArgs(sha, config));
  assert.notEqual(merged.status, 0);
  assert.match(merged.stderr, /dirty/);
  assert.equal(git(repo, ["rev-parse", "main"]).trim(), main);
  assert.equal(readFileSync(path.join(repo, "README.md"), "utf8"), "dirty\n");
});

test("bookkeeping commits on main are tolerated", () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS], REGEN);
  const sha = prepareCandidate(repo, config);

  const itemPath = path.join(repo, "backlog", "002-item.md");
  writeFileSync(itemPath, `${readFileSync(itemPath, "utf8")}Orchestrator note.\n`);
  git(repo, ["add", "backlog/002-item.md"]);
  git(repo, ["commit", "-m", "orchestrator note"]);

  const merged = runCli(repo, mergeArgs(sha, config));
  assert.equal(merged.status, 0, merged.stderr);

  const outside = git(repo, ["diff", "--name-only", sha, "main", "--", ".", ":(exclude)backlog"]).trim();
  assert.equal(outside, "");
  assert.equal(git(repo, ["rev-parse", `${sha}:feature.txt`]), git(repo, ["rev-parse", "main:feature.txt"]));
  assert.equal(git(repo, ["rev-parse", `${sha}:generated.txt`]), git(repo, ["rev-parse", "main:generated.txt"]));
  const item = readFileSync(itemPath, "utf8");
  assert.match(item, /Orchestrator note\./);
  assert.match(item, /^state: merged$/m);
  assert.match(item, new RegExp(`^commit: ${sha}$`, "m"));
});

test("a mixed commit on main is not tolerated", () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS]);
  const sha = prepareCandidate(repo, config);

  writeFileSync(path.join(repo, "backlog", "note.md"), "note\n");
  writeFileSync(path.join(repo, "mixed.txt"), "mixed\n");
  git(repo, ["add", "backlog/note.md", "mixed.txt"]);
  git(repo, ["commit", "-m", "mixed"]);
  const main = git(repo, ["rev-parse", "main"]).trim();

  const merged = runCli(repo, mergeArgs(sha, config));
  assert.notEqual(merged.status, 0);
  assert.match(merged.stderr, /stale base/);
  assert.equal(git(repo, ["rev-parse", "main"]).trim(), main);
});

test("a reverted non-backlog commit is still stale", () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS]);
  const sha = prepareCandidate(repo, config);

  commitFile(repo, "scratch.txt", "temp\n", "touch scratch");
  git(repo, ["rm", "scratch.txt"]);
  git(repo, ["commit", "-m", "revert scratch"]);
  const main = git(repo, ["rev-parse", "main"]).trim();

  const merged = runCli(repo, mergeArgs(sha, config));
  assert.notEqual(merged.status, 0);
  assert.match(merged.stderr, /stale base/);
  assert.equal(git(repo, ["rev-parse", "main"]).trim(), main);
});

test("dead lock and pid reuse do not block merge", () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS]);
  const sha = prepareCandidate(repo, config);
  const factory = commonFactory(repo);
  mkdirSync(factory, { recursive: true });

  writeFileSync(
    path.join(factory, "lock"),
    `${JSON.stringify({ pid: 2147483646, starttime: "1", token: "dead" })}\n`,
  );
  const dead = runCli(repo, mergeArgs(sha, config));
  assert.equal(dead.status, 0, dead.stderr);

  // Fresh repo for the pid-reuse case: the live test pid with a mismatched start time.
  const repo2 = initRepo();
  makeBranch(repo2);
  const config2 = writeConfig([PASS]);
  const sha2 = prepareCandidate(repo2, config2);
  const factory2 = commonFactory(repo2);
  mkdirSync(factory2, { recursive: true });
  writeFileSync(
    path.join(factory2, "lock"),
    `${JSON.stringify({ pid: process.pid, starttime: "1", token: "reused" })}\n`,
  );
  const reused = runCli(repo2, mergeArgs(sha2, config2));
  assert.equal(reused.status, 0, reused.stderr);
});

test("two merges at once do not both enter the critical section", async () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS]);
  const sha = prepareCandidate(repo, config);
  const marker = path.join(tempDir("factory-pause-"), "pause-marker");

  const first = spawnMerge(repo, mergeArgs(sha, config), {
    FACTORY_PAUSE_AFTER: "before-ref",
    FACTORY_PAUSE_MARKER: marker,
  });
  await waitForMarker(first, marker, "before-ref");

  const second = spawnMerge(repo, mergeArgs(sha, config));
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.equal(second.exitCode, null, "second merge finished while the first held the lock");

  assert.ok(first.pid);
  process.kill(first.pid, "SIGKILL");
  await waitForExit(first);

  const secondCode = await waitForExit(second);
  assert.equal(secondCode, 0);
  assert.equal(readFileSync(path.join(repo, "feature.txt"), "utf8"), "feature\n");

  const commits = git(repo, ["log", "--oneline", "main"]).trim().split("\n");
  const bookkeeping = commits.filter((line) => line.includes("Record item 2 as merged"));
  assert.equal(bookkeeping.length, 1);
});

test("interrupted merge finishes after a kill at each point", async () => {
  for (const phase of ["before-ref", "after-ref", "before-bookkeeping"]) {
    const repo = initRepo();
    makeBranch(repo);
    const config = writeConfig( [PASS]);
    const sha = prepareCandidate(repo, config);
    const marker = path.join(tempDir("factory-pause-"), `pause-${phase}`);
    const mainBefore = git(repo, ["rev-parse", "main"]).trim();

    const child = spawnMerge(repo, mergeArgs(sha, config), {
      FACTORY_PAUSE_AFTER: phase,
      FACTORY_PAUSE_MARKER: marker,
    });
    await waitForMarker(child, marker, phase);
    assert.ok(child.pid);
    process.kill(child.pid, "SIGKILL");
    const killed = await waitForExit(child);
    assert.equal(killed, null);

    if (phase === "before-ref") {
      assert.equal(git(repo, ["rev-parse", "main"]).trim(), mainBefore);
      assert.equal(existsSync(path.join(repo, "feature.txt")), false);
    }
    if (phase === "after-ref") {
      assert.equal(git(repo, ["rev-parse", "main"]).trim(), sha);
      assert.equal(existsSync(path.join(repo, "feature.txt")), false);
    }
    if (phase === "before-bookkeeping") {
      assert.equal(readFileSync(path.join(repo, "feature.txt"), "utf8"), "feature\n");
      const item = readFileSync(path.join(repo, "backlog", "002-item.md"), "utf8");
      assert.match(item, /^state: active$/m);
    }

    const rerun = runCli(repo, mergeArgs(sha, config));
    assert.equal(rerun.status, 0, `${phase}: ${rerun.stderr}`);
    assert.equal(readFileSync(path.join(repo, "feature.txt"), "utf8"), "feature\n");
    const item = readFileSync(path.join(repo, "backlog", "002-item.md"), "utf8");
    assert.match(item, /^state: merged$/m);
    assert.match(item, new RegExp(`^commit: ${sha}$`, "m"));

    const head = git(repo, ["rev-parse", "main"]).trim();
    const again = runCli(repo, mergeArgs(sha, config));
    assert.equal(again.status, 0, again.stderr);
    assert.equal(git(repo, ["rev-parse", "main"]).trim(), head);
    const bookkeeping = git(repo, ["log", "--oneline", "main"])
      .trim()
      .split("\n")
      .filter((line) => line.includes("Record item 2 as merged"));
    assert.equal(bookkeeping.length, 1, phase);
  }
});

test("merge refuses when the record does not cover a current gate", () => {
  const repo = initRepo();
  makeBranch(repo);
  const config = writeConfig( [PASS]);
  const sha = prepareCandidate(repo, config);
  const wider = writeConfig([PASS, 'node -e "process.exit(0) /* extra */"']);

  const merged = runCli(repo, mergeArgs(sha, wider));
  assert.notEqual(merged.status, 0);
  assert.match(merged.stderr, /does not cover gate/);
});

test("merge refuses an unmet dependency and a mismatched item", () => {
  const repo = initRepo();
  writeItem(repo, 2, { title: "Factory CLI", state: "active", depends: "[9]" });
  writeItem(repo, 9, { title: "Missing dep", state: "ready", depends: "[]" });
  git(repo, ["add", "backlog"]);
  git(repo, ["commit", "-m", "add dependency"]);
  makeBranch(repo);
  const config = writeConfig( [PASS]);
  const sha = prepareCandidate(repo, config);

  const blocked = runCli(repo, mergeArgs(sha, config));
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /unmerged 9/);

  const mismatch = runCli(repo, [
    "merge",
    sha,
    "--item",
    "1",
    "--verifier",
    "claude-sonnet-5.6",
    "--config",
    config,
  ]);
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /gate record is for item 2/);
});
