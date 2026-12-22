import { spawnSync } from "node:child_process";
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadConfig, type FactoryConfig } from "./config.ts";
import {
  FactoryError,
  branchCheckedOutAt,
  commonDir,
  git,
  gitRaw,
  resolveCommit,
  revParse,
} from "./gitutil.ts";
import { writeAtomic } from "./lock.ts";
import { providerOf } from "./providers.ts";

export type CandidateRecord = {
  commit: string;
  item: number;
  branch: string;
  builder: string;
  base: string;
  gates: { command: string; exitCode: number; log: string }[];
  logs: string;
  artifacts: string;
  regenerate: string | null;
};

export type CandidateArgs = {
  repo: string;
  branch: string;
  builder: string;
  item: number;
  configPath: string;
};

function factoryDir(repo: string): string {
  return path.join(commonDir(repo), "factory");
}

function safeName(command: string, index: number): string {
  const cleaned = command.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  const base = cleaned.slice(0, 60) || "gate";
  return `${String(index + 1).padStart(2, "0")}-${base}.log`;
}

function runCommand(command: string, cwd: string, logPath: string): number {
  mkdirSync(path.dirname(logPath), { recursive: true });
  const fd = openSync(logPath, "w");
  try {
    const result = spawnSync(command, {
      cwd,
      shell: true,
      stdio: ["ignore", fd, fd],
      env: process.env,
    });
    if (result.error) {
      return 1;
    }
    return result.status ?? 1;
  } finally {
    closeSync(fd);
  }
}

function abortRebase(worktree: string): void {
  gitRaw(worktree, ["rebase", "--abort"]);
}

function removeWorktree(repo: string, worktree: string): void {
  gitRaw(repo, ["worktree", "remove", "--force", worktree]);
  rmSync(worktree, { recursive: true, force: true });
  gitRaw(repo, ["worktree", "prune"]);
}

function copyArtifacts(worktree: string, dest: string, artifacts: string[]): void {
  mkdirSync(dest, { recursive: true });
  for (const rel of artifacts) {
    if (!rel || rel.includes("..") || path.isAbsolute(rel)) continue;
    const src = path.join(worktree, rel);
    if (!existsSync(src)) continue;
    cpSync(src, path.join(dest, rel), { recursive: true });
  }
}

function maybeUpdateBranch(repo: string, branch: string, commit: string): string | null {
  const checkedOut = branchCheckedOutAt(repo, branch);
  if (checkedOut) return checkedOut;
  const current = resolveCommit(repo, branch);
  if (current === commit) return null;
  git(repo, ["update-ref", `refs/heads/${branch}`, commit, current]);
  return null;
}

export function runCandidate(args: CandidateArgs): CandidateRecord {
  providerOf(args.builder);
  const config: FactoryConfig = loadConfig(args.configPath);
  const branchCommit = resolveCommit(args.repo, args.branch);
  const mainBefore = resolveCommit(args.repo, "main");
  const dir = factoryDir(args.repo);
  mkdirSync(dir, { recursive: true });

  const parent = mkdtempSync(path.join(tmpdir(), "factory-candidate-"));
  const worktree = path.join(parent, "wt");
  let commit = branchCommit;

  try {
    git(args.repo, ["worktree", "add", "--detach", worktree, branchCommit]);

    const rebase = gitRaw(worktree, ["rebase", "main"]);
    if (rebase.status !== 0) {
      abortRebase(worktree);
      const detail = (rebase.stderr || rebase.stdout).trim();
      throw new FactoryError(
        detail.includes("CONFLICT") || detail.toLowerCase().includes("conflict")
          ? `rebase onto main conflicted: ${detail}`
          : `rebase onto main failed: ${detail || "unknown error"}`,
      );
    }

    if (config.regenerate) {
      const regenLog = path.join(dir, "logs", "regenerate.log");
      const code = runCommand(config.regenerate, worktree, regenLog);
      if (code !== 0) {
        throw new FactoryError(`regenerate failed: ${config.regenerate}\nlog: ${regenLog}`);
      }
      const dirty = git(worktree, ["status", "--porcelain"]).trim();
      if (dirty) {
        git(worktree, ["add", "-A"]);
        git(worktree, ["commit", "-m", "Regenerate derived files."]);
      }
    }

    commit = revParse(worktree, "HEAD");
    git(args.repo, ["update-ref", `refs/factory/candidates/${commit}`, commit]);

    const logDir = path.join(dir, "logs", commit);
    const artifactDir = path.join(dir, "artifacts", commit);
    mkdirSync(logDir, { recursive: true });
    mkdirSync(artifactDir, { recursive: true });

    const gateResults: CandidateRecord["gates"] = [];
    for (let i = 0; i < config.gates.length; i++) {
      const command = config.gates[i];
      const logPath = path.join(logDir, safeName(command, i));
      const exitCode = runCommand(command, worktree, logPath);
      gateResults.push({ command, exitCode, log: logPath });
      if (exitCode !== 0) {
        const recordPath = path.join(dir, "records", `${commit}.json`);
        rmSync(recordPath, { force: true });
        throw new FactoryError(`gate failed: ${command}\nlog: ${logPath}`);
      }
    }

    copyArtifacts(worktree, artifactDir, config.artifacts);

    const record: CandidateRecord = {
      commit,
      item: args.item,
      branch: args.branch,
      builder: args.builder,
      base: mainBefore,
      gates: gateResults,
      logs: logDir,
      artifacts: artifactDir,
      regenerate: config.regenerate,
    };
    const recordPath = path.join(dir, "records", `${commit}.json`);
    writeAtomic(recordPath, `${JSON.stringify(record, null, 2)}\n`);

    const leftAt = maybeUpdateBranch(args.repo, args.branch, commit);
    console.log(`candidate ${commit}`);
    console.log(`record ${recordPath}`);
    console.log(`logs ${logDir}`);
    console.log(`artifacts ${artifactDir}`);
    if (leftAt) {
      console.log(`branch ${args.branch} left in place (checked out at ${leftAt})`);
    }
    return record;
  } catch (err) {
    abortRebase(worktree);
    throw err;
  } finally {
    removeWorktree(args.repo, worktree);
    rmSync(parent, { recursive: true, force: true });
  }
}
