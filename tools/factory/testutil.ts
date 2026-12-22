import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Gate, ProviderMap } from "./config.ts";
import { shellQuote } from "./gitutil.ts";

export const CLI = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "cli.ts",
);
export const NODE = process.execPath;
export const REAL_GIT = spawnSync("which", ["git"], {
  encoding: "utf8",
}).stdout.trim();
export const PASS = ":";
export const FAIL = "false";

export const TEST_PROVIDERS: ProviderMap = {
  anthropic: ["claude", "sonnet", "opus"],
  openai: ["gpt"],
  xai: ["grok"],
  google: ["gemini"],
  cursor: ["composer"],
};

export type CliResult = { status: number; stdout: string; stderr: string };

export function createHarness() {
  const temps: string[] = [];
  let home: string | null = null;
  // Gate folders and doctor's caches live under HOME; keep them in a throwaway.
  const testHome = () => (home ??= tempDir("factory-home-"));
  const children: ChildProcess[] = [];

  function cleanup(): void {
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
    temps.length = 0;
    home = null;
    children.length = 0;
  }

  function tempDir(prefix: string): string {
    const dir = mkdtempSync(path.join(tmpdir(), prefix));
    temps.push(dir);
    return dir;
  }

  function git(cwd: string, args: string[]): string {
    const result = spawnSync(REAL_GIT, args, { cwd, encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(
        `git ${args.join(" ")} failed: ${result.stderr || result.stdout}`,
      );
    }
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

  function writeConfig(
    repo: string,
    opts: {
      gates?: Gate[];
      extra?: Record<string, unknown>;
      artifacts?: string[];
      providers?: ProviderMap;
      gateFiles?: string[];
    } = {},
  ): void {
    mkdirSync(path.join(repo, "tools", "factory"), { recursive: true });
    writeFileSync(
      path.join(repo, "tools", "factory", "gates.json"),
      `${JSON.stringify({
        gates: opts.gates ?? [PASS],
        artifacts: opts.artifacts ?? [],
        providers: opts.providers ?? TEST_PROVIDERS,
        ...(opts.gateFiles ? { gateFiles: opts.gateFiles } : {}),
        ...opts.extra,
      })}\n`,
    );
  }

  function initRepo(
    gates: Gate[] = [PASS],
    prefix = "factory-repo-",
    extra: {
      providers?: ProviderMap;
      gateFiles?: string[];
      extra?: Record<string, unknown>;
    } = {},
  ): string {
    const repo = tempDir(prefix);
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
    writeConfig(repo, { gates, ...extra });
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

  function spawnCli(
    repo: string,
    args: string[],
    env: NodeJS.ProcessEnv = {},
  ): ChildProcess {
    const child = spawn(NODE, [CLI, ...args], {
      cwd: repo,
      env: { ...process.env, HOME: testHome(), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    return child;
  }

  function runCli(
    repo: string,
    args: string[],
    env: NodeJS.ProcessEnv = {},
  ): Promise<CliResult> {
    return new Promise((resolve) => {
      const child = spawnCli(repo, args, env);
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout?.on("data", (d: Buffer) => out.push(d));
      child.stderr?.on("data", (d: Buffer) => err.push(d));
      child.on("close", (code) => {
        resolve({
          status: code ?? 1,
          stdout: Buffer.concat(out).toString("utf8"),
          stderr: Buffer.concat(err).toString("utf8"),
        });
      });
    });
  }

  async function prepareCandidate(
    repo: string,
    builder = "grok-4.7",
    extraArgs: string[] = [],
  ): Promise<string> {
    const result = await runCli(repo, [
      "candidate",
      "item/002-factory",
      "--builder",
      builder,
      "--item",
      "2",
      ...extraArgs,
    ]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return candidateSha(result.stdout);
  }

  function installGitWrapper(dir: string): string {
    const bin = path.join(dir, "bin");
    mkdirSync(bin, { recursive: true });
    const wrapper = path.join(bin, "git");
    writeFileSync(
      wrapper,
      `#!/bin/sh
n=0
if [ -n "\${GIT_WRAP_COUNT:-}" ]; then
  [ -f "$GIT_WRAP_COUNT" ] && read -r n < "$GIT_WRAP_COUNT"
  n=$((n + 1))
  printf '%s\\n' "$n" > "$GIT_WRAP_COUNT"
fi
match_arg() {
  target=$1; shift
  for a in "$@"; do
    [ "$a" = "$target" ] && return 0
  done
  return 1
}
if [ "\${GIT_WRAP_KILL_AT:-0}" -gt 0 ] && [ "$n" = "$GIT_WRAP_KILL_AT" ]; then
  kill -9 "$PPID"
  exit 137
fi
if [ -n "\${GIT_WRAP_KILL_ON:-}" ] && match_arg "$GIT_WRAP_KILL_ON" "$@"; then
  kill -9 "$PPID"
  exit 137
fi
if [ -n "\${GIT_WRAP_HOOK:-}" ] && match_arg "$GIT_WRAP_HOOK" "$@"; then
  [ -n "\${GIT_WRAP_HOOK_FILE:-}" ] && printf 'hit\\n' > "$GIT_WRAP_HOOK_FILE"
  case "\${GIT_WRAP_DIRTY:-}" in
    tracked) printf 'dirty\\n' > README.md ;;
    untracked) printf 'dirt\\n' > scratch.txt ;;
    incoming) printf 'mine\\n' > feature.txt ;;
  esac
fi
exec ${shellQuote(REAL_GIT)} "$@"
`,
    );
    chmodSync(wrapper, 0o755);
    return bin;
  }

  return {
    cleanup,
    testHome,
    tempDir,
    git,
    writeItem,
    writeConfig,
    initRepo,
    commitFile,
    makeBranch,
    spawnCli,
    runCli,
    prepareCandidate,
    installGitWrapper,
  };
}

export function candidateSha(stdout: string): string {
  const match = /^candidate ([0-9a-f]{40})$/m.exec(stdout);
  assert.ok(match, stdout);
  return match[1]!;
}

export function mergeArgs(
  sha: string,
  verifier = "claude-sonnet-5.6",
  extra: string[] = [],
): string[] {
  return ["merge", sha, "--item", "2", "--verifier", verifier, ...extra];
}

export function factoryDir(repo: string): string {
  return path.join(repo, ".git", "factory");
}

export function waitExit(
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

export async function waitUntil(
  ready: () => boolean,
  label: string,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 10_000) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${label}`);
}

export function hasOpenFile(pid: number, suffix: string): boolean {
  try {
    for (const fd of readdirSync(`/proc/${pid}/fd`)) {
      try {
        if (readlinkSync(`/proc/${pid}/fd/${fd}`).endsWith(suffix)) return true;
      } catch {
        // fd closed concurrently.
      }
    }
  } catch {
    // Process not readable.
  }
  return false;
}
