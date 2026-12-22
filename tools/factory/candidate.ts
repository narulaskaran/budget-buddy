import { spawn, type ChildProcess } from "node:child_process";
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { loadConfig, type FactoryConfig } from "./config.ts";
import {
  FactoryError,
  changedPaths,
  commonDir,
  git,
  gitNul,
  gitRaw,
  mergeBase,
  resolveCommit,
} from "./gitutil.ts";
import { acquireLock } from "./lock.ts";
import { providerOf } from "./providers.ts";

export type CandidateRecord = {
  commit: string;
  item: number;
  branch: string;
  builder: string;
  gates: string[];
  regenerate: string | null;
  results: { command: string; exitCode: number; log: string }[];
  logs: string;
  artifacts: string;
};

type Ownership = { worktree: string };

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

function readRecord(repo: string, commit: string): CandidateRecord | null {
  const file = recordFile(repo, commit);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as CandidateRecord;
  } catch {
    return null;
  }
}

function writeAtomic(file: string, contents: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  writeFileSync(tmp, contents);
  renameSync(tmp, file);
}

function removeOwnedWorktree(repo: string, worktree: string): void {
  gitRaw(repo, ["worktree", "remove", "--force", worktree]);
  rmSync(worktree, { recursive: true, force: true });
}

function cleanupPrevious(repo: string): void {
  const file = ownerFile(repo);
  if (!existsSync(file)) return;
  try {
    const owned = JSON.parse(readFileSync(file, "utf8")) as Ownership;
    if (owned.worktree) removeOwnedWorktree(repo, owned.worktree);
  } catch {
    // A corrupt owner file is replaced by this run.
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

function installSignalCleanup(): void {
  const stop = (signal: NodeJS.Signals) => {
    killGateGroup();
    if (cleanupRepo && cleanupWorktree)
      removeOwnedWorktree(cleanupRepo, cleanupWorktree);
    if (cleanupRepo) rmSync(ownerFile(cleanupRepo), { force: true });
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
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
    child.on("exit", (code, signal) => {
      activeGate = null;
      closeSync(fd);
      resolve(signal ? 1 : (code ?? 1));
    });
    child.on("error", () => {
      activeGate = null;
      closeSync(fd);
      resolve(1);
    });
  });
}

function assertUnchanged(
  worktree: string,
  commit: string,
  label: string,
): void {
  const head = git(worktree, ["rev-parse", "HEAD"]).trim();
  if (head !== commit)
    throw new FactoryError(`${label} moved HEAD from the candidate`);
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
  if (untracked.length > 0) {
    throw new FactoryError(`${label} left untracked files: ${untracked[0]}`);
  }
}

function branchPaths(repo: string, base: string, tip: string): string[] {
  return gitNul(repo, ["diff", "-z", "--name-only", base, tip]);
}

function assertFactoryIsolation(paths: string[]): void {
  const factory = paths.some(
    (file) => file === "tools/factory" || file.startsWith("tools/factory/"),
  );
  const outside = paths.some(
    (file) => file !== "tools/factory" && !file.startsWith("tools/factory/"),
  );
  if (factory && outside) {
    throw new FactoryError(
      "branch changes tools/factory together with files outside it",
    );
  }
}

function gateNotes(paths: string[]): string[] {
  const interesting = paths.filter((file) => {
    if (
      file === "package.json" ||
      file === "Dockerfile" ||
      file === "docker-compose.yml" ||
      file === "compose.yml"
    )
      return true;
    if (file.startsWith("tools/")) return true;
    if (
      /(^|\/)(tsconfig.*|vitest\.config\..*|playwright\.config\..*|.*eslint.*|.*prettier.*|oxlint.*)$/.test(
        file,
      )
    )
      return true;
    return false;
  });
  return interesting;
}

function assertNoBacklogTouch(repo: string, base: string, tip: string): void {
  for (const commit of git(repo, ["rev-list", `${base}..${tip}`])
    .trim()
    .split("\n")
    .filter(Boolean)) {
    for (const file of changedPaths(repo, commit)) {
      if (file.startsWith("backlog/"))
        throw new FactoryError(`candidate touches backlog/: ${file}`);
    }
  }
}

export async function runCandidate(args: {
  repo: string;
  branch: string;
  builder: string;
  item: number;
  configPath: string | null;
}): Promise<void> {
  providerOf(args.builder);
  if (args.branch === "main" || args.branch === "refs/heads/main") {
    throw new FactoryError("candidate refuses main as the branch");
  }
  const config: FactoryConfig = loadConfig(args.repo, args.configPath);
  const dir = factoryDir(args.repo);
  mkdirSync(dir, { recursive: true });
  const release = acquireLock(dir, "candidate");
  installSignalCleanup();
  cleanupRepo = args.repo;
  try {
    cleanupPrevious(args.repo);
    const branchCommit = resolveCommit(args.repo, args.branch);
    const main = resolveCommit(args.repo, "main");
    const worktree = path.join(dir, "worktrees", `candidate-${process.pid}`);
    mkdirSync(path.dirname(worktree), { recursive: true });
    writeFileSync(ownerFile(args.repo), `${JSON.stringify({ worktree })}\n`);
    cleanupWorktree = worktree;

    git(args.repo, ["worktree", "add", "--detach", worktree, branchCommit]);
    const rebase = gitRaw(worktree, ["rebase", "main"]);
    if (rebase.status !== 0) {
      gitRaw(worktree, ["rebase", "--abort"]);
      const detail = (rebase.stderr || rebase.stdout.toString("utf8")).trim();
      throw new FactoryError(
        detail.toLowerCase().includes("conflict")
          ? `rebase onto main conflicted: ${detail}`
          : `rebase onto main failed: ${detail}`,
      );
    }

    if (config.regenerate) {
      const before = git(worktree, ["rev-parse", "HEAD"]).trim();
      const regenLog = path.join(dir, "logs", "regenerate.log");
      const code = await runCommand(config.regenerate, worktree, regenLog);
      if (code !== 0)
        throw new FactoryError(
          `regenerate failed: ${config.regenerate}\nlog: ${regenLog}`,
        );
      const changed =
        gitRaw(worktree, ["diff", "--quiet"]).status !== 0 ||
        gitRaw(worktree, ["diff", "--cached", "--quiet"]).status !== 0 ||
        gitNul(worktree, ["ls-files", "-z", "--others", "--exclude-standard"])
          .length > 0;
      if (changed) {
        git(worktree, ["add", "-A"]);
        git(worktree, ["commit", "-m", "Regenerate derived files."]);
      } else if (git(worktree, ["rev-parse", "HEAD"]).trim() !== before) {
        throw new FactoryError("regenerate moved HEAD from the candidate");
      }
      assertUnchanged(
        worktree,
        git(worktree, ["rev-parse", "HEAD"]).trim(),
        "regenerate",
      );
    }

    const commit = git(worktree, ["rev-parse", "HEAD"]).trim();
    const base = mergeBase(args.repo, main, commit);
    const paths = branchPaths(args.repo, base, commit);
    assertFactoryIsolation(paths);
    assertNoBacklogTouch(args.repo, base, commit);

    const existing = readRecord(args.repo, commit);
    if (
      existing &&
      (existing.builder !== args.builder || existing.item !== args.item)
    ) {
      throw new FactoryError(
        `commit ${commit} is already recorded for builder ${existing.builder} item ${existing.item}`,
      );
    }
    rmSync(recordFile(args.repo, commit), { force: true });

    git(args.repo, ["update-ref", `refs/factory/candidates/${commit}`, commit]);
    const logDir = path.join(dir, "logs", commit);
    const artifactDir = path.join(dir, "artifacts", commit);
    mkdirSync(logDir, { recursive: true });
    mkdirSync(artifactDir, { recursive: true });

    const results: CandidateRecord["results"] = [];
    try {
      for (let i = 0; i < config.gates.length; i++) {
        const command = config.gates[i] ?? "";
        const logPath = path.join(
          logDir,
          `${String(i + 1).padStart(2, "0")}.log`,
        );
        const exitCode = await runCommand(command, worktree, logPath);
        results.push({ command, exitCode, log: logPath });
        if (exitCode !== 0)
          throw new FactoryError(`gate failed: ${command}\nlog: ${logPath}`);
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
      rmSync(recordFile(args.repo, commit), { force: true });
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
      regenerate: config.regenerate,
      results,
      logs: logDir,
      artifacts: artifactDir,
    };
    writeAtomic(
      recordFile(args.repo, commit),
      `${JSON.stringify(record, null, 2)}\n`,
    );

    const notes = gateNotes(paths);
    console.log(`candidate ${commit}`);
    console.log(`record ${recordFile(args.repo, commit)}`);
    console.log(`logs ${logDir}`);
    console.log(`artifacts ${artifactDir}`);
    if (notes.length > 0)
      console.log(`note: gate-related files changed: ${notes.join(", ")}`);
  } finally {
    if (cleanupWorktree) removeOwnedWorktree(args.repo, cleanupWorktree);
    rmSync(ownerFile(args.repo), { force: true });
    cleanupWorktree = null;
    release();
  }
}
