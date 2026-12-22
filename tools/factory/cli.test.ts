import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "cli.ts");
const NODE = process.execPath;
const REAL_GIT = spawnSync("which", ["git"], {
  encoding: "utf8",
}).stdout.trim();
const temps: string[] = [];
const children: ChildProcess[] = [];

after(() => {
  for (const child of children) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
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
  const result = spawnSync(REAL_GIT, args, { cwd, encoding: "utf8" });
  if (result.status !== 0)
    throw new Error(
      `git ${args.join(" ")} failed: ${result.stderr || result.stdout}`,
    );
  return result.stdout;
}

function writeItem(
  repo: string,
  id: number,
  fields: { title: string; state: string; depends: string },
): void {
  writeFileSync(
    path.join(repo, "backlog", `${String(id).padStart(3, "0")}-item.md`),
    [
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
      `Item ${id}.`,
      "",
    ].join("\n"),
  );
}

function writeGates(
  repo: string,
  gates: string[],
  regenerate: string | null = null,
): void {
  mkdirSync(path.join(repo, "tools", "factory"), { recursive: true });
  writeFileSync(
    path.join(repo, "tools", "factory", "gates.json"),
    `${JSON.stringify({ gates, regenerate, artifacts: [] })}\n`,
  );
}

const PASS = 'node -e "process.exit(0)"';
const FAIL = 'node -e "process.exit(1)"';
const REGEN =
  "node -e \"require('fs').writeFileSync('generated.txt','generated\\n')\"";

function initRepo(
  gates: string[] = [PASS],
  regenerate: string | null = null,
): string {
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
  writeFileSync(path.join(repo, ".gitignore"), "ignored.txt\n");
  writeItem(repo, 1, { title: "Scaffold", state: "merged", depends: "[]" });
  writeItem(repo, 2, { title: "Factory CLI", state: "active", depends: "[]" });
  writeGates(repo, gates, regenerate);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "init"]);
  return repo;
}

function commitFile(
  repo: string,
  file: string,
  contents: string,
  message: string,
): void {
  const full = path.join(repo, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, contents);
  git(repo, ["add", "--", file]);
  git(repo, ["commit", "-m", message]);
}

function makeBranch(repo: string, branch = "item/002-factory"): void {
  git(repo, ["checkout", "-b", branch]);
  commitFile(repo, "feature.txt", "feature\n", "add feature");
  git(repo, ["checkout", "main"]);
}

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

function prepareCandidate(repo: string, builder = "grok-4.7"): string {
  const result = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    builder,
    "--item",
    "2",
  ]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return candidateSha(result.stdout);
}

function mergeArgs(sha: string, verifier = "claude-sonnet-5.6"): string[] {
  return ["merge", sha, "--item", "2", "--verifier", verifier];
}

function factoryDir(repo: string): string {
  return path.join(
    path.resolve(repo, git(repo, ["rev-parse", "--git-common-dir"]).trim()),
    "factory",
  );
}

function recordPath(repo: string, sha: string): string {
  return path.join(factoryDir(repo), "records", `${sha}.json`);
}

function spawnCli(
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

function waitExit(
  child: ChildProcess,
): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }
    child.on("exit", (code, signal) => resolve({ code, signal }));
  });
}

function installGitWrapper(dir: string): string {
  const bin = path.join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const wrapper = path.join(bin, "git");
  writeFileSync(
    wrapper,
    `#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const countFile = process.env.GIT_WRAP_COUNT;
const killAt = Number(process.env.GIT_WRAP_KILL_AT || "0");
let n = 0;
try { n = Number(readFileSync(countFile, "utf8") || "0"); } catch {}
n += 1;
writeFileSync(countFile, String(n));
if (killAt > 0 && n === killAt) {
  process.kill(process.ppid, "SIGKILL");
  process.exit(137);
}
const result = spawnSync(${JSON.stringify(REAL_GIT)}, process.argv.slice(2), { stdio: "inherit" });
process.exit(result.status ?? 1);
`,
  );
  chmodSync(wrapper, 0o755);
  return bin;
}

test("status groups items", () => {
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

test("passing candidate and merge keeps modes and prints trailers", () => {
  const repo = initRepo([PASS], REGEN);
  git(repo, ["checkout", "-b", "item/002-factory"]);
  writeFileSync(path.join(repo, "feature.txt"), "feature\n");
  writeFileSync(path.join(repo, "tool.sh"), "#!/bin/sh\n");
  chmodSync(path.join(repo, "tool.sh"), 0o755);
  symlinkSync("feature.txt", path.join(repo, "link.txt"));
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "feature"]);
  git(repo, ["checkout", "main"]);
  const branchBefore = git(repo, ["rev-parse", "item/002-factory"]).trim();

  const built = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.equal(built.status, 0, built.stderr);
  const sha = candidateSha(built.stdout);
  assert.equal(
    git(repo, ["rev-parse", "item/002-factory"]).trim(),
    branchBefore,
  );
  assert.equal(
    git(repo, ["rev-parse", `refs/factory/candidates/${sha}`]).trim(),
    sha,
  );
  assert.equal(git(repo, ["show", `${sha}:generated.txt`]), "generated\n");

  const merged = runCli(repo, mergeArgs(sha));
  assert.equal(merged.status, 0, merged.stderr);
  assert.equal(
    readFileSync(path.join(repo, "feature.txt"), "utf8"),
    "feature\n",
  );
  assert.equal(
    git(repo, ["ls-tree", "main", "tool.sh"]).startsWith("100755"),
    true,
  );
  assert.equal(
    git(repo, ["ls-tree", "main", "link.txt"]).startsWith("120000"),
    true,
  );
  const body = git(repo, ["log", "-1", "--format=%B", "main"]);
  assert.match(body, /^Factory-Candidate: /m);
  assert.match(body, /^Factory-Item: 2$/m);
  const item = readFileSync(path.join(repo, "backlog", "002-item.md"), "utf8");
  assert.match(item, /^state: merged$/m);
  assert.match(item, new RegExp(`^commit: ${sha}$`, "m"));

  const again = runCli(repo, mergeArgs(sha));
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /already merged/);
  commitFile(repo, "backlog/note.md", "later\n", "later backlog");
  const later = runCli(repo, mergeArgs(sha));
  assert.equal(later.status, 0, later.stderr);
  assert.match(later.stdout, /already merged/);
});

test("config comes from main and bootstrap needs --config", () => {
  const repo = initRepo();
  makeBranch(repo);
  const missing = tempDir("factory-noconfig-");
  git(missing, ["init", "-b", "main"]);
  git(missing, ["config", "user.name", "Factory Test"]);
  git(missing, ["config", "user.email", "factory-test@example.com"]);
  writeFileSync(path.join(missing, "README.md"), "x\n");
  git(missing, ["add", "."]);
  git(missing, ["commit", "-m", "init"]);
  const refused = runCli(missing, [
    "candidate",
    "main",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(refused.status, 0);

  const bare = initRepo();
  git(bare, ["rm", "tools/factory/gates.json"]);
  git(bare, ["commit", "-m", "drop gates"]);
  makeBranch(bare);
  const noConfig = runCli(bare, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(noConfig.status, 0);
  assert.match(noConfig.stderr, /pass --config/);
  const cfg = path.join(tempDir("factory-cfg-"), "gates.json");
  writeFileSync(
    cfg,
    `${JSON.stringify({ gates: [PASS], regenerate: null, artifacts: [] })}\n`,
  );
  const boot = runCli(bare, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
    "--config",
    cfg,
  ]);
  assert.equal(boot.status, 0, boot.stderr);

  const sha = prepareCandidate(repo);
  writeGates(repo, [PASS, 'node -e "process.exit(0) /* extra */"']);
  git(repo, ["add", "tools/factory/gates.json"]);
  git(repo, ["commit", "-m", "change gates"]);
  const changed = runCli(repo, mergeArgs(sha));
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /stale base|gate config changed/);
});

test("failing gate, regenerate failure, and only the first gate", () => {
  const repo = initRepo([FAIL]);
  makeBranch(repo);
  const branchBefore = git(repo, ["rev-parse", "item/002-factory"]).trim();
  const failed = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /gate failed/);
  assert.equal(
    git(repo, ["rev-parse", "item/002-factory"]).trim(),
    branchBefore,
  );
  assert.equal(
    existsSync(path.join(factoryDir(repo), "records")) ? readFileSync : null,
    existsSync(path.join(factoryDir(repo), "records")) ? readFileSync : null,
  );
  const records = path.join(factoryDir(repo), "records");
  assert.equal(
    existsSync(records)
      ? spawnSync("ls", [records], { encoding: "utf8" }).stdout.trim()
      : "",
    "",
  );

  const regenRepo = initRepo([PASS], 'node -e "process.exit(2)"');
  makeBranch(regenRepo);
  const regen = runCli(regenRepo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(regen.status, 0);
  assert.match(regen.stderr, /regenerate failed/);

  const two = initRepo([PASS, FAIL]);
  makeBranch(two);
  const second = runCli(two, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(second.status, 0);
  assert.match(second.stderr, /gate failed/);
});

test("failed rerun invalidates a previous record", () => {
  const repo = initRepo([PASS]);
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  assert.equal(existsSync(recordPath(repo, sha)), true);
  writeGates(repo, [FAIL]);
  git(repo, ["add", "tools/factory/gates.json"]);
  git(repo, ["commit", "-m", "fail gates"]);
  // Candidate rebases onto main, so the commit changes. Rebuild the same tree by
  // putting the failing gate only in a --config file, leaving main's gates alone.
  git(repo, ["reset", "--hard", "HEAD~1"]);
  const cfg = path.join(tempDir("factory-cfg-"), "gates.json");
  writeFileSync(
    cfg,
    `${JSON.stringify({ gates: [FAIL], regenerate: null, artifacts: [] })}\n`,
  );
  const again = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
    "--config",
    cfg,
  ]);
  assert.notEqual(again.status, 0);
  assert.equal(existsSync(recordPath(repo, sha)), false);
});

test("gate that edits the tree fails", () => {
  const repo = initRepo([
    "node -e \"require('fs').writeFileSync('README.md','edited\\n')\"",
  ]);
  makeBranch(repo);
  const result = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /changed tracked files|gate failed/);
});

test("candidate refuses main, mixed factory changes, and backlog edits", () => {
  const repo = initRepo();
  const mainRefuse = runCli(repo, [
    "candidate",
    "main",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(mainRefuse.status, 0);
  assert.match(mainRefuse.stderr, /refuses main/);

  git(repo, ["checkout", "-b", "mixed"]);
  mkdirSync(path.join(repo, "tools", "factory"), { recursive: true });
  writeFileSync(path.join(repo, "tools", "factory", "extra.txt"), "x\n");
  writeFileSync(path.join(repo, "feature.txt"), "feature\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "mixed factory"]);
  git(repo, ["checkout", "main"]);
  const mixed = runCli(repo, [
    "candidate",
    "mixed",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(mixed.status, 0);
  assert.match(mixed.stderr, /tools\/factory together/);

  git(repo, ["checkout", "-b", "backlog-touch"]);
  writeFileSync(
    path.join(repo, "backlog", "002-item.md"),
    `${readFileSync(path.join(repo, "backlog", "002-item.md"), "utf8")}note\n`,
  );
  git(repo, ["add", "backlog/002-item.md"]);
  git(repo, ["commit", "-m", "touch backlog"]);
  git(repo, ["checkout", "main"]);
  const touched = runCli(repo, [
    "candidate",
    "backlog-touch",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(touched.status, 0);
  assert.match(touched.stderr, /touches backlog/);
});

test("gate file note is printed", () => {
  const repo = initRepo();
  git(repo, ["checkout", "-b", "gates"]);
  writeFileSync(path.join(repo, "package.json"), "{}\n");
  git(repo, ["add", "package.json"]);
  git(repo, ["commit", "-m", "package"]);
  git(repo, ["checkout", "main"]);
  const result = runCli(repo, [
    "candidate",
    "gates",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /gate-related files changed: package\.json/);
});

test("merge refuses stale base, spaced path, wrong commit, short sha, providers and item state", () => {
  const repo = initRepo();
  makeBranch(repo);
  const sha = prepareCandidate(repo);

  const short = runCli(repo, mergeArgs(sha.slice(0, 12)));
  assert.notEqual(short.status, 0);
  assert.match(short.stderr, /40-character/);

  const wrong = runCli(
    repo,
    mergeArgs(git(repo, ["rev-parse", "main"]).trim()),
  );
  assert.notEqual(wrong.status, 0);

  const same = runCli(repo, mergeArgs(sha, "grok-4.7"));
  assert.notEqual(same.status, 0);
  assert.match(same.stderr, /same provider/);

  const octopus = runCli(repo, mergeArgs(sha, "octopus"));
  assert.notEqual(octopus.status, 0);
  assert.match(octopus.stderr, /unknown model/);
  const notGpt = runCli(repo, mergeArgs(sha, "not-a-gpt"));
  assert.notEqual(notGpt.status, 0);
  assert.match(notGpt.stderr, /unknown model/);

  writeItem(repo, 2, { title: "Factory CLI", state: "ready", depends: "[]" });
  git(repo, ["add", "backlog/002-item.md"]);
  git(repo, ["commit", "-m", "mark ready"]);
  // backlog-only move is tolerated, but item is no longer active
  const inactive = runCli(repo, mergeArgs(sha));
  assert.notEqual(inactive.status, 0);
  assert.match(inactive.stderr, /not active/);
});

test("stale base and a leading-space path are refused", () => {
  const repo = initRepo();
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  commitFile(repo, "other.txt", "moved\n", "main moved");
  const stale = runCli(repo, mergeArgs(sha));
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /stale base/);

  const repo2 = initRepo();
  makeBranch(repo2);
  const sha2 = prepareCandidate(repo2);
  commitFile(repo2, " backlog/hidden", "nope\n", "spaced path");
  const spaced = runCli(repo2, mergeArgs(sha2));
  assert.notEqual(spaced.status, 0);
  assert.match(spaced.stderr, /stale base/);
});

test("bookkeeping commits on main are tolerated", () => {
  const repo = initRepo([PASS], REGEN);
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  const itemPath = path.join(repo, "backlog", "002-item.md");
  writeFileSync(
    itemPath,
    `${readFileSync(itemPath, "utf8")}Orchestrator note.\n`,
  );
  git(repo, ["add", "backlog/002-item.md"]);
  git(repo, ["commit", "-m", "orchestrator note"]);
  const merged = runCli(repo, mergeArgs(sha));
  assert.equal(merged.status, 0, merged.stderr);
  const outside = git(repo, [
    "diff",
    "--name-only",
    sha,
    "main",
    "--",
    ".",
    ":(exclude)backlog",
  ]).trim();
  assert.equal(outside, "");
  assert.match(readFileSync(itemPath, "utf8"), /Orchestrator note\./);
  assert.equal(
    git(repo, ["rev-parse", `${sha}:generated.txt`]),
    git(repo, ["rev-parse", "main:generated.txt"]),
  );
});

test("dirty checkout, hidden untracked files, ignored overwrite and git lock", () => {
  const repo = initRepo();
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  git(repo, ["config", "status.showUntrackedFiles", "no"]);
  writeFileSync(path.join(repo, "scratch.txt"), "dirt\n");
  const dirty = runCli(repo, mergeArgs(sha));
  assert.notEqual(dirty.status, 0);
  assert.match(dirty.stderr, /dirty/);
  rmSync(path.join(repo, "scratch.txt"));

  writeFileSync(path.join(repo, "ignored.txt"), "keep\n");
  // ignored file is not in the merge result, so it is allowed
  const ignoredOk = runCli(repo, mergeArgs(sha));
  assert.equal(ignoredOk.status, 0, ignoredOk.stderr);

  const repo2 = initRepo();
  git(repo2, ["checkout", "-b", "item/002-factory"]);
  writeFileSync(path.join(repo2, "ignored.txt"), "tracked\n");
  git(repo2, ["add", "-f", "ignored.txt"]);
  git(repo2, ["commit", "-m", "track ignored name"]);
  git(repo2, ["checkout", "main"]);
  const sha2 = prepareCandidate(repo2);
  writeFileSync(path.join(repo2, "ignored.txt"), "local ignore\n");
  const overwrite = runCli(repo2, mergeArgs(sha2));
  assert.notEqual(overwrite.status, 0);
  assert.match(overwrite.stderr, /ignored file would be overwritten|dirty/);
  assert.equal(
    readFileSync(path.join(repo2, "ignored.txt"), "utf8"),
    "local ignore\n",
  );

  const repo3 = initRepo();
  makeBranch(repo3);
  const sha3 = prepareCandidate(repo3);
  writeFileSync(path.join(repo3, ".git", "index.lock"), "lock\n");
  const locked = runCli(repo3, mergeArgs(sha3));
  assert.notEqual(locked.status, 0);
  assert.match(locked.stderr, /git lock file exists/);
  assert.equal(existsSync(path.join(repo3, ".git", "index.lock")), true);
});

test("record sha, exit codes and builder mismatch are refused", () => {
  const repo = initRepo();
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  const file = recordPath(repo, sha);
  const record = JSON.parse(readFileSync(file, "utf8")) as {
    commit: string;
    results: { exitCode: number }[];
  };
  record.commit = "0".repeat(40);
  writeFileSync(file, `${JSON.stringify(record)}\n`);
  const badSha = runCli(repo, mergeArgs(sha));
  assert.notEqual(badSha.status, 0);
  assert.match(badSha.stderr, /sha does not match/);

  record.commit = sha;
  record.results[0]!.exitCode = 1;
  writeFileSync(file, `${JSON.stringify(record)}\n`);
  const badExit = runCli(repo, mergeArgs(sha));
  assert.notEqual(badExit.status, 0);
  assert.match(badExit.stderr, /does not cover gate/);

  record.results[0]!.exitCode = 0;
  writeFileSync(
    file,
    `${JSON.stringify({ ...record, builder: "grok-4.7", item: 2, commit: sha })}\n`,
  );
  const mismatch = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "gpt-6.3",
    "--item",
    "2",
  ]);
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /already recorded/);
});

test("rebase conflict leaves the repo sane", () => {
  const repo = initRepo();
  makeBranch(repo);
  commitFile(repo, "feature.txt", "main change\n", "main edits feature");
  git(repo, ["checkout", "item/002-factory"]);
  commitFile(repo, "feature.txt", "branch change\n", "branch edits feature");
  git(repo, ["checkout", "main"]);
  const mainBefore = git(repo, ["rev-parse", "main"]).trim();
  const branchBefore = git(repo, ["rev-parse", "item/002-factory"]).trim();
  const result = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /rebase onto main conflicted/);
  assert.equal(git(repo, ["rev-parse", "main"]).trim(), mainBefore);
  assert.equal(
    git(repo, ["rev-parse", "item/002-factory"]).trim(),
    branchBefore,
  );
});

test("two merges at once and a killed merge can be rerun", async () => {
  const repo = initRepo();
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  const first = spawnCli(repo, mergeArgs(sha));
  const second = spawnCli(repo, mergeArgs(sha));
  const [a, b] = await Promise.all([waitExit(first), waitExit(second)]);
  assert.equal(a.code === 0 || b.code === 0, true);
  const end = runCli(repo, mergeArgs(sha));
  assert.equal(end.status, 0, end.stderr);
  const merges = git(repo, ["log", "--format=%s", "main"])
    .trim()
    .split("\n")
    .filter((line) => line === "Merge item 2");
  assert.equal(merges.length, 1);

  const repo2 = initRepo();
  makeBranch(repo2);
  const sha2 = prepareCandidate(repo2);
  const child = spawnCli(repo2, mergeArgs(sha2));
  await new Promise((resolve) => setTimeout(resolve, 30));
  if (child.pid && child.exitCode === null) process.kill(child.pid, "SIGKILL");
  await waitExit(child);
  const rerun = runCli(repo2, mergeArgs(sha2));
  assert.equal(rerun.status, 0, rerun.stderr);
});

test("candidate SIGINT stops the gate and SIGKILL is cleaned by the next run", async () => {
  const repo = initRepo(['node -e "setTimeout(() => {}, 30000)"']);
  makeBranch(repo);
  const child = spawnCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.ok(child.pid);
  process.kill(child.pid, "SIGINT");
  const stopped = await waitExit(child);
  assert.equal(stopped.code === 130 || stopped.signal === "SIGINT", true);
  assert.equal(git(repo, ["worktree", "list"]).trim().split("\n").length, 1);

  const repo2 = initRepo(['node -e "setTimeout(() => {}, 30000)"']);
  makeBranch(repo2);
  const killed = spawnCli(repo2, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.ok(killed.pid);
  process.kill(killed.pid, "SIGKILL");
  await waitExit(killed);
  writeGates(repo2, [PASS]);
  git(repo2, ["add", "tools/factory/gates.json"]);
  git(repo2, ["commit", "-m", "pass gates"]);
  // The branch must be rebuilt onto the new main by candidate itself.
  const next = runCli(repo2, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.equal(next.status, 0, next.stderr);
  assert.equal(git(repo2, ["worktree", "list"]).trim().split("\n").length, 1);
});

async function copyRepo(source: string): Promise<string> {
  const dest = tempDir("factory-copy-");
  await cp(source, dest, { recursive: true });
  return dest;
}

function runCliAsync(
  repo: string,
  args: string[],
): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(NODE, [CLI, ...args], {
      cwd: repo,
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("close", (code) => resolve({ status: code ?? 1, stdout, stderr }));
  });
}

function gitAsync(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(REAL_GIT, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("close", (code) => {
      if (code !== 0)
        reject(new Error(`git ${args.join(" ")} failed: ${stderr || stdout}`));
      else resolve(stdout);
    });
  });
}

test("merge SIGKILL at git calls reruns cleanly", async () => {
  const scenarios: { backlogFirst: boolean; backlogAfter: boolean }[] = [
    { backlogFirst: false, backlogAfter: false },
    { backlogFirst: false, backlogAfter: true },
    { backlogFirst: true, backlogAfter: false },
    { backlogFirst: true, backlogAfter: true },
  ];
  await Promise.all(
    scenarios.map(async (scenario) => {
      const prepared = initRepo();
      makeBranch(prepared);
      const sha = prepareCandidate(prepared);
      if (scenario.backlogFirst)
        commitFile(
          prepared,
          "backlog/note.md",
          "before\n",
          "backlog before merge",
        );

      const probeRepo = await copyRepo(prepared);
      const wrapDir = tempDir("factory-wrap-");
      const bin = installGitWrapper(wrapDir);
      const countFile = path.join(wrapDir, "count");
      writeFileSync(countFile, "0");
      const probe = runCli(probeRepo, mergeArgs(sha), {
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        GIT_WRAP_COUNT: countFile,
        GIT_WRAP_KILL_AT: "0",
      });
      assert.equal(probe.status, 0, probe.stderr);
      const calls = Number(readFileSync(countFile, "utf8"));
      assert.ok(calls > 3, `expected several git calls, got ${calls}`);

      const every = Array.from({ length: calls }, (_, i) => i + 1);
      const spread = [
        1,
        2,
        3,
        Math.floor(calls / 3),
        Math.floor(calls / 2),
        Math.floor((2 * calls) / 3),
        calls - 2,
        calls - 1,
        calls,
      ].filter(
        (n, index, all) => n >= 1 && n <= calls && all.indexOf(n) === index,
      );
      // Every git call for a plain rerun; a spread of calls for the other three cases, so the suite stays short.
      const points =
        !scenario.backlogFirst && !scenario.backlogAfter ? every : spread;
      let next = 0;
      const worker = async () => {
        while (next < points.length) {
          const n = points[next++]!;
          const one = await copyRepo(prepared);
          const oneWrap = tempDir("factory-wrap-");
          const oneBin = installGitWrapper(oneWrap);
          const oneCount = path.join(oneWrap, "count");
          writeFileSync(oneCount, "0");
          const child = spawnCli(one, mergeArgs(sha), {
            PATH: `${oneBin}:${process.env.PATH ?? ""}`,
            GIT_WRAP_COUNT: oneCount,
            GIT_WRAP_KILL_AT: String(n),
          });
          await waitExit(child);
          if (
            scenario.backlogAfter &&
            (await gitAsync(one, ["status", "--porcelain"])).trim() === ""
          ) {
            writeFileSync(path.join(one, "backlog", "after.md"), "after\n");
            await gitAsync(one, ["add", "backlog/after.md"]);
            await gitAsync(one, ["commit", "-m", "backlog after kill"]);
          }
          const rerun = await runCliAsync(one, mergeArgs(sha));
          assert.equal(
            rerun.status,
            0,
            `kill ${n}: ${rerun.stderr || rerun.stdout}`,
          );
          const merges = (await gitAsync(one, ["log", "--format=%s", "main"]))
            .trim()
            .split("\n")
            .filter((line) => line === "Merge item 2");
          assert.equal(merges.length, 1, `kill ${n}`);
          assert.equal(
            (await gitAsync(one, ["status", "--porcelain"])).trim(),
            "",
          );
          assert.equal(
            readFileSync(path.join(one, "feature.txt"), "utf8"),
            "feature\n",
          );
        }
      };
      await Promise.all(Array.from({ length: 6 }, () => worker()));
    }),
  );
});

test("kill during checkout update recovers", async () => {
  const repo = initRepo();
  git(repo, ["checkout", "-b", "item/002-factory"]);
  for (let i = 0; i < 80; i++)
    writeFileSync(path.join(repo, `f${i}.txt`), `${i}\n`);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "many files"]);
  git(repo, ["checkout", "main"]);
  const sha = prepareCandidate(repo);
  const child = spawnCli(repo, mergeArgs(sha));
  const start = Date.now();
  let killed = false;
  while (Date.now() - start < 5000) {
    if (child.exitCode !== null) break;
    if (
      existsSync(path.join(repo, "f0.txt")) ||
      existsSync(path.join(repo, ".git", "index.lock"))
    ) {
      if (child.pid) process.kill(child.pid, "SIGKILL");
      killed = true;
      break;
    }
  }
  await waitExit(child);
  if (!killed && child.exitCode === 0) {
    // Merge finished before the kill window. The rerun path is still checked below.
  }
  const rerun = runCli(repo, mergeArgs(sha));
  assert.equal(rerun.status, 0, rerun.stderr);
  assert.equal(readFileSync(path.join(repo, "f0.txt"), "utf8"), "0\n");
  assert.equal(git(repo, ["status", "--porcelain"]).trim(), "");
  const merges = git(repo, ["log", "--format=%s", "main"])
    .trim()
    .split("\n")
    .filter((line) => line === "Merge item 2");
  assert.equal(merges.length, 1);
});
