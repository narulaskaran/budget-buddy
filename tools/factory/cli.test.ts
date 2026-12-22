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
import { gateFilesChanged } from "./candidate.ts";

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
  state: string,
  depends = "[]",
): void {
  writeFileSync(
    path.join(repo, "backlog", `${String(id).padStart(3, "0")}-item.md`),
    `---\nid: ${id}\ntitle: Item ${id}\nstate: ${state}\ndepends: ${depends}\nbuilder:\nverifier:\ncommit:\n---\n`,
  );
}

function writeGates(repo: string, gates: string[]): void {
  mkdirSync(path.join(repo, "tools", "factory"), { recursive: true });
  writeFileSync(
    path.join(repo, "tools", "factory", "gates.json"),
    `${JSON.stringify({ gates, artifacts: [] })}\n`,
  );
}

const PASS = 'node -e "process.exit(0)"';
const FAIL = 'node -e "process.exit(1)"';

function initRepo(gates: string[] = [PASS]): string {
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
  writeItem(repo, 1, "merged");
  writeItem(repo, 2, "active");
  writeGates(repo, gates);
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
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), contents);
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
  assert.ok(match, stdout);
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
  return path.join(repo, ".git", "factory");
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
    child.on("close", (code, signal) => resolve({ code, signal }));
  });
}

async function waitUntil(ready: () => boolean, label: string): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 10_000) {
    if (ready()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`timed out waiting for ${label}`);
}

test("status and a passing merge", () => {
  const repo = initRepo();
  writeItem(repo, 3, "ready", "[1]");
  writeItem(repo, 4, "ready", "[3]");
  git(repo, ["add", "backlog"]);
  git(repo, ["commit", "-m", "items"]);
  const status = runCli(repo, ["status"]);
  assert.match(status.stdout, /# ready\n3 Item 3/);
  assert.match(status.stdout, /# blocked\n4 Item 4 needs 3/);
  makeBranch(repo);
  const branchBefore = git(repo, ["rev-parse", "item/002-factory"]).trim();
  const sha = prepareCandidate(repo);
  assert.equal(
    git(repo, ["rev-parse", "item/002-factory"]).trim(),
    branchBefore,
  );
  const merged = runCli(repo, mergeArgs(sha));
  assert.equal(merged.status, 0, merged.stderr);
  assert.equal(
    readFileSync(path.join(repo, "feature.txt"), "utf8"),
    "feature\n",
  );
  assert.match(
    readFileSync(path.join(repo, "backlog", "002-item.md"), "utf8"),
    /^state: merged$/m,
  );
  const again = runCli(repo, mergeArgs(sha));
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /already merged/);
});

test("config on main cannot be overridden", () => {
  const repo = initRepo(["false"]);
  makeBranch(repo);
  const cfg = path.join(tempDir("cfg-"), "gates.json");
  writeFileSync(cfg, `${JSON.stringify({ gates: ["true"], artifacts: [] })}\n`);
  const refused = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
    "--config",
    cfg,
  ]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /--config is refused/);

  const bare = initRepo();
  git(bare, ["rm", "tools/factory/gates.json"]);
  git(bare, ["commit", "-m", "drop gates"]);
  makeBranch(bare);
  const missing = runCli(bare, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.match(missing.stderr, /pass --config/);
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
});

test("gate file changes are refused unless allowed, including renames", () => {
  const repo = initRepo();
  git(repo, ["checkout", "-b", "gates"]);
  writeFileSync(
    path.join(repo, "package.json"),
    `${JSON.stringify({ scripts: { "check:full": "true" }, devDependencies: {} })}\n`,
  );
  git(repo, ["add", "package.json"]);
  git(repo, ["commit", "-m", "weaken scripts"]);
  git(repo, ["checkout", "main"]);
  const refused = runCli(repo, [
    "candidate",
    "gates",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /gate files/);
  const allowed = runCli(repo, [
    "candidate",
    "gates",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
    "--allow-gate-changes",
  ]);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.match(allowed.stdout, /gate files: package\.json/);
  const sha = candidateSha(allowed.stdout);
  const record = JSON.parse(
    readFileSync(path.join(factoryDir(repo), "records", `${sha}.json`), "utf8"),
  ) as { gateFiles: string[] };
  assert.deepEqual(record.gateFiles, ["package.json"]);
  const merged = runCli(repo, mergeArgs(sha));
  assert.equal(merged.status, 0, merged.stderr);
  assert.match(
    git(repo, ["log", "-1", "--format=%B", "main"]),
    /Factory-Gate-Files: package\.json/,
  );

  const renamed = initRepo();
  git(renamed, ["checkout", "-b", "rename"]);
  git(renamed, ["mv", "tools/factory/gates.json", "gates.json"]);
  git(renamed, ["commit", "-m", "move gates"]);
  git(renamed, ["checkout", "main"]);
  const moved = runCli(renamed, [
    "candidate",
    "rename",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(moved.status, 0);
  assert.match(moved.stderr, /tools\/factory together|gate files/);
});

test("regenerate is gone and rebase does not move the source branch", () => {
  const repo = initRepo();
  git(repo, ["config", "rebase.updateRefs", "true"]);
  makeBranch(repo);
  const before = git(repo, ["rev-parse", "item/002-factory"]).trim();
  commitFile(repo, "main.txt", "main\n", "move main");
  const result = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(repo, ["rev-parse", "item/002-factory"]).trim(), before);
  assert.equal(git(repo, ["rev-parse", "main"]).trim() !== before, true);
  assert.equal(existsSync(path.join(repo, "generated.txt")), false);
});

test("failed gates, record invalidation, and builder memory", () => {
  const repo = initRepo([FAIL]);
  makeBranch(repo);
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

  const pass = initRepo([
    'node -e "process.exit(process.env.FAIL_GATE ? 1 : 0)"',
  ]);
  makeBranch(pass);
  const rebuilt = runCli(pass, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.equal(rebuilt.status, 0, rebuilt.stderr);
  const rebuiltSha = candidateSha(rebuilt.stdout);
  const failedAgain = runCli(
    pass,
    ["candidate", "item/002-factory", "--builder", "grok-4.7", "--item", "2"],
    { FAIL_GATE: "1" },
  );
  assert.notEqual(failedAgain.status, 0);
  assert.equal(
    existsSync(path.join(factoryDir(pass), "records", `${rebuiltSha}.json`)),
    false,
  );
  const other = runCli(pass, [
    "candidate",
    "item/002-factory",
    "--builder",
    "gpt-6.3",
    "--item",
    "2",
  ]);
  assert.notEqual(other.status, 0);
  assert.match(other.stderr, /already recorded/);
});

test("gate must leave HEAD, detachment and the tree alone", () => {
  const moved = initRepo(["git commit --allow-empty -m moved"]);
  makeBranch(moved);
  const head = runCli(moved, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(head.status, 0);
  assert.match(head.stderr, /moved HEAD/);

  const attached = initRepo(["git checkout -b attached"]);
  makeBranch(attached);
  const branch = runCli(attached, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(branch.status, 0);
  assert.match(branch.stderr, /attached to a branch/);

  const edited = initRepo([
    "node -e \"require('fs').writeFileSync('README.md','edited\\n')\"",
  ]);
  makeBranch(edited);
  const dirty = runCli(edited, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.notEqual(dirty.status, 0);
  assert.match(dirty.stderr, /changed tracked files/);
});

test("candidate requires a local branch ahead of main", () => {
  const repo = initRepo();
  makeBranch(repo);
  git(repo, ["tag", "same", "main"]);
  for (const name of ["HEAD", "same", "main", "missing"]) {
    const result = runCli(repo, [
      "candidate",
      name,
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]);
    assert.notEqual(result.status, 0, name);
  }
  git(repo, ["branch", "empty", "main"]);
  const empty = runCli(repo, [
    "candidate",
    "empty",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.match(empty.stderr, /no commit beyond main/);
});

test("merge refuses stale, wrong, provider, item, dependency and dirty cases", () => {
  const repo = initRepo();
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  assert.match(
    runCli(repo, mergeArgs(sha.slice(0, 12))).stderr,
    /40-character/,
  );
  assert.notEqual(
    runCli(repo, mergeArgs(git(repo, ["rev-parse", "main"]).trim())).status,
    0,
  );
  assert.match(
    runCli(repo, mergeArgs(sha, "grok-4.7")).stderr,
    /same provider/,
  );
  assert.match(runCli(repo, mergeArgs(sha, "octopus")).stderr, /unknown model/);
  assert.match(
    runCli(repo, mergeArgs(sha, "not-a-gpt")).stderr,
    /unknown model/,
  );
  const other = initRepo();
  makeBranch(other);
  const gemini = candidateSha(
    runCli(other, [
      "candidate",
      "item/002-factory",
      "--builder",
      "gemini-4",
      "--item",
      "2",
    ]).stdout,
  );
  assert.equal(runCli(other, mergeArgs(gemini, "composer-2.5")).status, 0);

  const dep = initRepo();
  writeItem(dep, 2, "active", "[9]");
  writeItem(dep, 9, "ready");
  git(dep, ["add", "backlog"]);
  git(dep, ["commit", "-m", "dep"]);
  makeBranch(dep);
  const depSha = prepareCandidate(dep);
  assert.match(runCli(dep, mergeArgs(depSha)).stderr, /unmerged 9/);

  const dirty = initRepo();
  makeBranch(dirty);
  const dirtySha = prepareCandidate(dirty);
  git(dirty, ["config", "status.showUntrackedFiles", "no"]);
  writeFileSync(path.join(dirty, "scratch.txt"), "dirt\n");
  assert.match(runCli(dirty, mergeArgs(dirtySha)).stderr, /dirty/);
  rmSync(path.join(dirty, "scratch.txt"));
  writeFileSync(path.join(dirty, "README.md"), "changed\n");
  assert.match(runCli(dirty, mergeArgs(dirtySha)).stderr, /tracked/);

  const item = initRepo();
  makeBranch(item);
  const itemSha = prepareCandidate(item);
  const mismatch = runCli(item, [
    "merge",
    itemSha,
    "--item",
    "1",
    "--verifier",
    "claude-sonnet-5.6",
  ]);
  assert.match(mismatch.stderr, /gate record is for item 2/);
});

test("bookkeeping, stale base, lock file and ignored overwrite", () => {
  const repo = initRepo();
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  commitFile(repo, "backlog/note.md", "note\n", "backlog");
  assert.equal(runCli(repo, mergeArgs(sha)).status, 0);

  const stale = initRepo();
  makeBranch(stale);
  const staleSha = prepareCandidate(stale);
  commitFile(stale, "other.txt", "x\n", "move");
  assert.match(runCli(stale, mergeArgs(staleSha)).stderr, /stale base/);
  commitFile(stale, " backlog/hidden", "no\n", "space");
  assert.match(runCli(stale, mergeArgs(staleSha)).stderr, /stale base/);

  const locked = initRepo();
  makeBranch(locked);
  const lockedSha = prepareCandidate(locked);
  writeFileSync(path.join(locked, ".git", "index.lock"), "lock\n");
  assert.match(
    runCli(locked, mergeArgs(lockedSha)).stderr,
    /git lock file exists/,
  );
  assert.equal(existsSync(path.join(locked, ".git", "index.lock")), true);
});

test("already merged requires the item file", () => {
  const repo = initRepo();
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  assert.equal(runCli(repo, mergeArgs(sha)).status, 0);
  const item = path.join(repo, "backlog", "002-item.md");
  writeFileSync(
    item,
    readFileSync(item, "utf8").replace("state: merged", "state: active"),
  );
  git(repo, ["add", "backlog/002-item.md"]);
  git(repo, ["commit", "-m", "reopen"]);
  const refused = runCli(repo, mergeArgs(sha));
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /item file is active/);
});

test("record sha and exit codes are checked", () => {
  const repo = initRepo();
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  const file = path.join(factoryDir(repo), "records", `${sha}.json`);
  const record = JSON.parse(readFileSync(file, "utf8")) as {
    commit: string;
    results: { exitCode: number }[];
  };
  record.commit = "0".repeat(40);
  writeFileSync(file, `${JSON.stringify(record)}\n`);
  assert.match(runCli(repo, mergeArgs(sha)).stderr, /sha does not match/);
  record.commit = sha;
  record.results[0]!.exitCode = 1;
  writeFileSync(file, `${JSON.stringify(record)}\n`);
  assert.match(runCli(repo, mergeArgs(sha)).stderr, /does not cover gate/);
});

test("two merges at once and a killed merge rerun", async () => {
  const repo = initRepo();
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  const first = spawnCli(repo, mergeArgs(sha));
  const second = spawnCli(repo, mergeArgs(sha));
  const [a, b] = await Promise.all([waitExit(first), waitExit(second)]);
  assert.equal(a.code === 0 || b.code === 0, true);
  assert.equal(runCli(repo, mergeArgs(sha)).status, 0);
  const merges = git(repo, ["log", "--format=%s", "main"])
    .trim()
    .split("\n")
    .filter((line) => line === "Merge item 2");
  assert.equal(merges.length, 1);
});

test("SIGINT kills the gate process group", async () => {
  const repo = initRepo([
    "node -e \"const {spawn}=require('child_process'); const c=spawn('sleep',['30'],{cwd:'/'}); require('fs').writeFileSync(process.env.GATE_PID, String(c.pid)); setTimeout(()=>{}, 30000)\"",
  ]);
  makeBranch(repo);
  const pidFile = path.join(repo, ".git", "gate.pid");
  const child = spawnCli(
    repo,
    ["candidate", "item/002-factory", "--builder", "grok-4.7", "--item", "2"],
    { GATE_PID: pidFile },
  );
  await waitUntil(() => existsSync(pidFile), "gate pid");
  const gatePid = Number(readFileSync(pidFile, "utf8"));
  assert.ok(child.pid);
  process.kill(child.pid, "SIGINT");
  await waitExit(child);
  await waitUntil(() => {
    try {
      process.kill(gatePid, 0);
      return false;
    } catch {
      return true;
    }
  }, "gate process exit");
});

test("SIGKILL cleanup stops leftover gate processes", async () => {
  const repo = initRepo([
    "node -e \"const {spawn}=require('child_process'); const c=spawn('sleep',['30'],{detached:true,stdio:'ignore'}); c.unref(); require('fs').writeFileSync(process.env.GATE_PID, String(c.pid)); setTimeout(()=>{}, 30000)\"",
  ]);
  makeBranch(repo);
  const pidFile = path.join(repo, ".git", "gate.pid");
  const child = spawnCli(
    repo,
    ["candidate", "item/002-factory", "--builder", "grok-4.7", "--item", "2"],
    { GATE_PID: pidFile },
  );
  await waitUntil(() => existsSync(pidFile), "gate pid");
  const gatePid = Number(readFileSync(pidFile, "utf8"));
  assert.ok(child.pid);
  process.kill(child.pid, "SIGKILL");
  await waitExit(child);
  writeGates(repo, [PASS]);
  git(repo, ["add", "tools/factory/gates.json"]);
  git(repo, ["commit", "-m", "pass"]);
  const next = runCli(repo, [
    "candidate",
    "item/002-factory",
    "--builder",
    "grok-4.7",
    "--item",
    "2",
  ]);
  assert.equal(next.status, 0, next.stderr);
  await waitUntil(() => {
    try {
      process.kill(gatePid, 0);
      return false;
    } catch {
      return true;
    }
  }, "leftover gate exit");
});

test("ignored overwrite, mixed factory changes and rebase conflict", () => {
  const repo = initRepo();
  git(repo, ["checkout", "-b", "item/002-factory"]);
  writeFileSync(path.join(repo, "ignored.txt"), "tracked\n");
  git(repo, ["add", "-f", "ignored.txt"]);
  git(repo, ["commit", "-m", "track ignored"]);
  git(repo, ["checkout", "main"]);
  const sha = prepareCandidate(repo);
  writeFileSync(path.join(repo, "ignored.txt"), "local\n");
  const overwrite = runCli(repo, mergeArgs(sha));
  assert.notEqual(overwrite.status, 0);
  assert.match(overwrite.stderr, /ignored file would be overwritten|dirty/);

  const mixed = initRepo();
  git(mixed, ["checkout", "-b", "mixed"]);
  mkdirSync(path.join(mixed, "tools", "factory"), { recursive: true });
  writeFileSync(path.join(mixed, "tools", "factory", "extra.txt"), "x\n");
  writeFileSync(path.join(mixed, "feature.txt"), "feature\n");
  git(mixed, ["add", "."]);
  git(mixed, ["commit", "-m", "mixed"]);
  git(mixed, ["checkout", "main"]);
  assert.match(
    runCli(mixed, [
      "candidate",
      "mixed",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]).stderr,
    /tools\/factory together/,
  );

  const conflict = initRepo();
  makeBranch(conflict);
  commitFile(conflict, "feature.txt", "main\n", "main edit");
  git(conflict, ["checkout", "item/002-factory"]);
  commitFile(conflict, "feature.txt", "branch\n", "branch edit");
  git(conflict, ["checkout", "main"]);
  assert.match(
    runCli(conflict, [
      "candidate",
      "item/002-factory",
      "--builder",
      "grok-4.7",
      "--item",
      "2",
    ]).stderr,
    /conflict/,
  );
});

test("every file that can weaken a gate is recognised", () => {
  const repo = initRepo();
  const gate = [
    ".oxlintrc.json",
    ".prettierrc",
    "Dockerfile",
    "docker-compose.yml",
    "playwright.config.ts",
    "tools/factory/gates.json",
    "tools/release.sh",
    "tsconfig.json",
    "vitest.config.ts",
  ];
  for (const file of [...gate, "apps/web/src/main.tsx", "tools/factory/x.ts"])
    commitFile(repo, file, "{}\n", file);
  const base = git(repo, ["rev-list", "--max-parents=0", "main"]).trim();
  assert.deepEqual(gateFilesChanged(repo, base, "main"), gate);
});
