import { spawn, type ChildProcess } from "node:child_process";
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { loadConfig, type FactoryConfig } from "./config.ts";
import {
  FactoryError,
  commonDir,
  git,
  gitNul,
  gitRaw,
  mergeBase,
  resolveCommit,
  showFile,
} from "./gitutil.ts";
import { acquireLock } from "./lock.ts";
import { providerOf } from "./providers.ts";

export type GateResult = {
  command: string;
  exitCode: number;
  durationMs: number;
  log: string;
};

export type CandidateRecord = {
  commit: string;
  item: number;
  branch: string;
  builder: string;
  gates: string[];
  configGateFiles: string[];
  gateFiles: string[];
  results: GateResult[];
  logs: string;
  artifacts: string;
};

type BuilderNote = { builder: string; item: number };

let activeGate: ChildProcess | null = null;
let cleanupRepo: string | null = null;
let cleanupWorktree: string | null = null;

function factoryDir(repo: string): string {
  return path.join(commonDir(repo), "factory");
}

function ownerFile(repo: string): string {
  return path.join(factoryDir(repo), "candidate-owner.json");
}

function recordFile(repo: string, commit: string): string {
  return path.join(factoryDir(repo), "records", `${commit}.json`);
}

function builderFile(repo: string, commit: string): string {
  return path.join(factoryDir(repo), "builders", `${commit}.json`);
}

function writeAtomic(file: string, contents: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  writeFileSync(tmp, contents);
  renameSync(tmp, file);
}

function formatDuration(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

function stopWorktreeProcesses(worktree: string): void {
  const root = path.resolve(worktree);
  for (const pidText of readdirSync("/proc")) {
    if (!/^\d+$/.test(pidText) || Number(pidText) === process.pid) continue;
    try {
      const cwd = readlinkSync(`/proc/${pidText}/cwd`);
      if (cwd === root || cwd.startsWith(`${root}/`))
        process.kill(Number(pidText), "SIGKILL");
    } catch {
      // Process exited or cwd is unreadable.
    }
  }
}

function removeOwnedWorktree(repo: string, worktree: string): void {
  stopWorktreeProcesses(worktree);
  gitRaw(repo, ["worktree", "remove", "--force", worktree]);
  rmSync(worktree, { recursive: true, force: true });
}

function cleanupPrevious(repo: string): void {
  const file = ownerFile(repo);
  if (!existsSync(file)) return;
  try {
    const owned = JSON.parse(readFileSync(file, "utf8")) as {
      worktree?: string;
    };
    if (owned.worktree) removeOwnedWorktree(repo, owned.worktree);
  } catch {
    // Replaced by this run.
  }
  rmSync(file, { force: true });
}

function killGateGroup(): void {
  const pid = activeGate?.pid;
  if (!pid) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

function installSignalCleanup(): () => void {
  const stop = (signal: NodeJS.Signals) => {
    killGateGroup();
    if (cleanupRepo && cleanupWorktree)
      removeOwnedWorktree(cleanupRepo, cleanupWorktree);
    if (cleanupRepo) rmSync(ownerFile(cleanupRepo), { force: true });
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  return () => {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  };
}

function runCommand(
  command: string,
  cwd: string,
  logPath: string,
): Promise<number> {
  mkdirSync(path.dirname(logPath), { recursive: true });
  const fd = openSync(logPath, "w");
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      detached: true,
      stdio: ["ignore", fd, fd],
      env: process.env,
    });
    activeGate = child;
    const done = (code: number) => {
      activeGate = null;
      closeSync(fd);
      resolve(code);
    };
    child.on("exit", (code, signal) => done(signal ? 1 : (code ?? 1)));
    child.on("error", () => done(1));
  });
}

function assertUnchanged(
  worktree: string,
  commit: string,
  label: string,
): void {
  if (git(worktree, ["rev-parse", "HEAD"]).trim() !== commit) {
    throw new FactoryError(`${label} moved HEAD from the candidate`);
  }
  if (gitRaw(worktree, ["symbolic-ref", "-q", "HEAD"]).status === 0) {
    throw new FactoryError(`${label} left HEAD attached to a branch`);
  }
  if (
    gitRaw(worktree, ["diff", "--quiet"]).status !== 0 ||
    gitRaw(worktree, ["diff", "--cached", "--quiet"]).status !== 0
  ) {
    throw new FactoryError(`${label} changed tracked files`);
  }
  const untracked = gitNul(worktree, [
    "ls-files",
    "-z",
    "--others",
    "--exclude-standard",
  ]);
  if (untracked.length > 0)
    throw new FactoryError(`${label} left untracked files: ${untracked[0]}`);
}

function branchPaths(repo: string, base: string, tip: string): string[] {
  return gitNul(repo, ["diff", "-z", "--no-renames", "--name-only", base, tip]);
}

const EMPTY_PACKAGE_GATE = JSON.stringify({
  scripts: null,
  devDependencies: null,
});

function packageGateChanged(
  repo: string,
  base: string,
  tip: string,
  file: string,
): boolean {
  const before = showFile(repo, base, file);
  const after = showFile(repo, tip, file);
  if (before === after) return false;
  const pick = (text: string | null) => {
    if (!text) return EMPTY_PACKAGE_GATE;
    try {
      const parsed = JSON.parse(text) as {
        scripts?: unknown;
        devDependencies?: unknown;
      };
      return JSON.stringify({
        scripts: parsed.scripts ?? null,
        devDependencies: parsed.devDependencies ?? null,
      });
    } catch {
      return text;
    }
  };
  return pick(before) !== pick(after);
}

function compilePathPattern(pattern: string): RegExp {
  let body = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "*" && pattern[i + 1] === "*") {
      body += ".*";
      i++;
    } else if (ch === "*") body += "[^/]*";
    else if (ch === "?") body += "[^/]";
    else body += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${body}$`);
}

function isGateFile(file: string, extraMatchers: RegExp[]): boolean {
  if (file === "tools/factory/gates.json") return true;
  if (file.startsWith("tools/") && !file.startsWith("tools/factory/"))
    return true;
  if (
    file === "Dockerfile" ||
    file === "docker-compose.yml" ||
    file === "docker-compose.yaml" ||
    file === "compose.yml" ||
    file === "compose.yaml" ||
    file === "pnpm-workspace.yaml" ||
    file === "pnpm-workspace.yml"
  )
    return true;
  if (
    /(^|\/)(tsconfig.*\.json|vitest\.config\..*|playwright\.config\..*|.*eslint.*|.*prettier.*|\.?oxlint[^/]*)$/.test(
      file,
    )
  )
    return true;
  return extraMatchers.some((re) => re.test(file));
}

export function gateFilesChanged(
  repo: string,
  base: string,
  tip: string,
  extraGateFiles: string[] = [],
): string[] {
  const paths = branchPaths(repo, base, tip);
  const extraMatchers = extraGateFiles.map(compilePathPattern);
  const files = paths.filter((file) => isGateFile(file, extraMatchers));
  for (const file of paths) {
    if (
      (file === "package.json" || file.endsWith("/package.json")) &&
      packageGateChanged(repo, base, tip, file)
    ) {
      files.push(file);
    }
  }
  return [...new Set(files)].sort();
}

function assertFactoryIsolation(paths: string[]): void {
  const factory = paths.some(
    (file) => file === "tools/factory" || file.startsWith("tools/factory/"),
  );
  const outside = paths.some(
    (file) => file !== "tools/factory" && !file.startsWith("tools/factory/"),
  );
  if (factory && outside)
    throw new FactoryError(
      "branch changes tools/factory together with files outside it",
    );
}

function requireBranch(repo: string, branch: string): string {
  if (branch === "main")
    throw new FactoryError("candidate refuses main as the branch");
  const ref = gitRaw(repo, [
    "show-ref",
    "--verify",
    "--quiet",
    `refs/heads/${branch}`,
  ]);
  if (ref.status !== 0)
    throw new FactoryError(
      `candidate requires an existing local branch: ${branch}`,
    );
  const tip = resolveCommit(repo, `refs/heads/${branch}`);
  const main = resolveCommit(repo, "main");
  const ahead = git(repo, ["rev-list", "--count", `${main}..${tip}`]).trim();
  if (ahead === "0")
    throw new FactoryError(`branch ${branch} has no commit beyond main`);
  return tip;
}

function withStateLock<T>(repo: string, fn: () => T): T {
  const release = acquireLock(factoryDir(repo), "state");
  try {
    return fn();
  } finally {
    release();
  }
}

export async function runCandidate(args: {
  repo: string;
  branch: string;
  builder: string;
  item: number;
  configPath: string | null;
  allowGateChanges: boolean;
}): Promise<void> {
  const config: FactoryConfig = loadConfig(args.repo, args.configPath);
  providerOf(args.builder, config.providers);
  const dir = factoryDir(args.repo);
  mkdirSync(dir, { recursive: true });
  const release = acquireLock(dir, "candidate");
  const uninstallSignals = installSignalCleanup();
  cleanupRepo = args.repo;
  try {
    cleanupPrevious(args.repo);
    const branchCommit = requireBranch(args.repo, args.branch);
    withStateLock(args.repo, () =>
      rmSync(recordFile(args.repo, branchCommit), { force: true }),
    );
    const main = resolveCommit(args.repo, "main");
    const worktree = path.join(dir, "worktrees", `candidate-${process.pid}`);
    mkdirSync(path.dirname(worktree), { recursive: true });
    writeFileSync(ownerFile(args.repo), `${JSON.stringify({ worktree })}\n`);
    cleanupWorktree = worktree;

    git(args.repo, ["worktree", "add", "--detach", worktree, branchCommit]);
    const rebase = gitRaw(worktree, ["rebase", "--no-update-refs", "main"]);
    if (rebase.status !== 0) {
      gitRaw(worktree, ["rebase", "--abort"]);
      const detail = (rebase.stderr || rebase.stdout.toString("utf8")).trim();
      throw new FactoryError(
        detail.toLowerCase().includes("conflict")
          ? `rebase onto main conflicted: ${detail}`
          : `rebase onto main failed: ${detail}`,
      );
    }

    const commit = git(worktree, ["rev-parse", "HEAD"]).trim();
    const base = mergeBase(args.repo, main, commit);
    const paths = branchPaths(args.repo, base, commit);
    assertFactoryIsolation(paths);
    const gateFiles = gateFilesChanged(
      args.repo,
      base,
      commit,
      config.gateFiles,
    );
    if (gateFiles.length > 0 && !args.allowGateChanges) {
      throw new FactoryError(
        `candidate changes gate files: ${gateFiles.join(", ")}; pass --allow-gate-changes to continue`,
      );
    }

    withStateLock(args.repo, () => {
      const noted = existsSync(builderFile(args.repo, commit))
        ? (JSON.parse(
            readFileSync(builderFile(args.repo, commit), "utf8"),
          ) as BuilderNote)
        : null;
      if (
        noted &&
        (noted.builder !== args.builder || noted.item !== args.item)
      ) {
        throw new FactoryError(
          `commit ${commit} is already recorded for builder ${noted.builder} item ${noted.item}`,
        );
      }
      writeAtomic(
        builderFile(args.repo, commit),
        `${JSON.stringify({ builder: args.builder, item: args.item })}\n`,
      );
      rmSync(recordFile(args.repo, commit), { force: true });
    });

    git(args.repo, ["update-ref", `refs/factory/candidates/${commit}`, commit]);
    const logDir = path.join(dir, "logs", commit);
    const artifactDir = path.join(dir, "artifacts", commit);
    mkdirSync(logDir, { recursive: true });
    mkdirSync(artifactDir, { recursive: true });

    const results: GateResult[] = [];
    try {
      for (let i = 0; i < config.gates.length; i++) {
        const command = config.gates[i] ?? "";
        const logPath = path.join(
          logDir,
          `${String(i + 1).padStart(2, "0")}.log`,
        );
        const start = performance.now();
        const exitCode = await runCommand(command, worktree, logPath);
        const durationMs = Math.max(0, Math.round(performance.now() - start));
        results.push({ command, exitCode, durationMs, log: logPath });
        if (exitCode !== 0) {
          throw new FactoryError(
            `gate failed (${formatDuration(durationMs)}): ${command}\nlog: ${logPath}`,
          );
        }
        try {
          assertUnchanged(worktree, commit, `gate ${command}`);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          throw new FactoryError(
            `gate failed: ${command}: ${message}\nlog: ${logPath}`,
          );
        }
      }
    } catch (err) {
      withStateLock(args.repo, () =>
        rmSync(recordFile(args.repo, commit), { force: true }),
      );
      throw err;
    }

    for (const rel of config.artifacts) {
      if (!rel || rel.includes("..") || path.isAbsolute(rel)) continue;
      const src = path.join(worktree, rel);
      if (existsSync(src))
        cpSync(src, path.join(artifactDir, rel), { recursive: true });
    }

    const record: CandidateRecord = {
      commit,
      item: args.item,
      branch: args.branch,
      builder: args.builder,
      gates: config.gates,
      configGateFiles: config.gateFiles,
      gateFiles,
      results,
      logs: logDir,
      artifacts: artifactDir,
    };
    withStateLock(args.repo, () =>
      writeAtomic(
        recordFile(args.repo, commit),
        `${JSON.stringify(record, null, 2)}\n`,
      ),
    );

    console.log(`candidate ${commit}`);
    console.log(`record ${recordFile(args.repo, commit)}`);
    console.log(`logs ${logDir}`);
    console.log(`artifacts ${artifactDir}`);
    for (let i = 0; i < results.length; i++) {
      const res = results[i]!;
      console.log(
        `gate ${i + 1} (${formatDuration(res.durationMs)}): ${res.command}`,
      );
    }
    if (gateFiles.length > 0)
      console.log(`gate files: ${gateFiles.join(", ")}`);
  } finally {
    uninstallSignals();
    if (cleanupWorktree) removeOwnedWorktree(args.repo, cleanupWorktree);
    rmSync(ownerFile(args.repo), { force: true });
    cleanupWorktree = null;
    release();
  }
}
