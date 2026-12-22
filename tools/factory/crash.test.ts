import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  chmodSync,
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
const REAL_GIT = spawnSync("which", ["git"], {
  encoding: "utf8",
}).stdout.trim();
const temps: string[] = [];
const children: ChildProcess[] = [];
const FULL_CRASH = process.env.FACTORY_FULL_CRASH === "1";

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

function installGitWrapper(dir: string, onCommand = ""): string {
  const bin = path.join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const wrapper = path.join(bin, "git");
  writeFileSync(
    wrapper,
    `#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const countFile = process.env.GIT_WRAP_COUNT;
const killAt = Number(process.env.GIT_WRAP_KILL_AT || "0");
let n = 0;
try { n = Number(readFileSync(countFile, "utf8") || "0"); } catch {}
n += 1;
if (countFile) writeFileSync(countFile, String(n));
if (killAt > 0 && n === killAt) {
  process.kill(process.ppid, "SIGKILL");
  process.exit(137);
}
const hook = process.env.GIT_WRAP_HOOK;
if (hook && args.includes(hook)) {
  writeFileSync(process.env.GIT_WRAP_HOOK_FILE, "hit\\n");
  const dirty = process.env.GIT_WRAP_DIRTY;
  if (dirty === "tracked") writeFileSync("README.md", "dirty\\n");
  if (dirty === "untracked") writeFileSync("scratch.txt", "dirt\\n");
}
const result = spawnSync(${JSON.stringify(REAL_GIT)}, args, { stdio: "inherit" });
process.exit(result.status ?? 1);
`,
  );
  chmodSync(wrapper, 0o755);
  void onCommand;
  return bin;
}

test("late dirty checks refuse tracked and untracked files", async () => {
  await Promise.all(
    ["tracked", "untracked"].map(async (kind) => {
      const repo = initRepo();
      makeBranch(repo);
      const sha = prepareCandidate(repo);
      const main = git(repo, ["rev-parse", "main"]).trim();
      const bin = installGitWrapper(tempDir("wrap-"));
      const result = runCli(repo, mergeArgs(sha), {
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        GIT_WRAP_HOOK: "commit-tree",
        GIT_WRAP_DIRTY: kind,
        GIT_WRAP_HOOK_FILE: path.join(repo, ".git", "hook-hit"),
      });
      assert.notEqual(result.status, 0, kind);
      assert.match(result.stderr, /dirty/);
      assert.match(result.stderr, /git -C /);
      assert.equal(git(repo, ["rev-parse", "main"]).trim(), main);
    }),
  );
});

test("crash sample reruns cleanly", async () => {
  const repo = initRepo();
  makeBranch(repo);
  const sha = prepareCandidate(repo);
  const wrap = tempDir("wrap-");
  const bin = installGitWrapper(wrap);
  const countFile = path.join(wrap, "count");
  writeFileSync(countFile, "0");
  const probeRepo = tempDir("probe-");
  spawnSync("cp", ["-a", `${repo}/.`, probeRepo]);
  const probe = runCli(probeRepo, mergeArgs(sha), {
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    GIT_WRAP_COUNT: countFile,
    GIT_WRAP_KILL_AT: "0",
  });
  assert.equal(probe.status, 0, probe.stderr);
  const calls = Number(readFileSync(countFile, "utf8"));
  const points = FULL_CRASH
    ? Array.from({ length: calls }, (_, i) => i + 1)
    : [1, calls];
  await Promise.all(
    points.map(async (n) => {
      const one = tempDir("crash-");
      spawnSync("cp", ["-a", `${repo}/.`, one]);
      const oneWrap = tempDir("wrap-");
      const oneBin = installGitWrapper(oneWrap);
      const oneCount = path.join(oneWrap, "count");
      writeFileSync(oneCount, "0");
      const child = spawnCli(one, mergeArgs(sha), {
        PATH: `${oneBin}:${process.env.PATH ?? ""}`,
        GIT_WRAP_COUNT: oneCount,
        GIT_WRAP_KILL_AT: String(n),
      });
      await waitExit(child);
      const rerun = runCli(one, mergeArgs(sha));
      assert.equal(rerun.status, 0, `kill ${n}: ${rerun.stderr}`);
      const merges = git(one, ["log", "--format=%s", "main"])
        .trim()
        .split("\n")
        .filter((line) => line === "Merge item 2");
      assert.equal(merges.length, 1);
      assert.equal(git(one, ["status", "--porcelain"]).trim(), "");
    }),
  );
});
