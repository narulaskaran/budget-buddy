import { spawnSync } from "node:child_process";
import path from "node:path";

export class FactoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FactoryError";
  }
}

export type GitResult = {
  status: number;
  stdout: string;
  stderr: string;
};

const GIT_FLAGS = ["-c", "commit.gpgsign=false", "-c", "core.editor=true"];

export function gitRaw(
  cwd: string,
  args: string[],
  opts?: { env?: NodeJS.ProcessEnv; input?: string | Buffer; maxBuffer?: number },
): GitResult {
  const result = spawnSync("git", [...GIT_FLAGS, ...args], {
    cwd,
    env: opts?.env ?? process.env,
    input: opts?.input,
    encoding: "utf8",
    maxBuffer: opts?.maxBuffer ?? 32 * 1024 * 1024,
  });
  if (result.error) {
    throw new FactoryError(`git failed to start: ${result.error.message}`);
  }
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

export function git(
  cwd: string,
  args: string[],
  opts?: { env?: NodeJS.ProcessEnv; input?: string | Buffer },
): string {
  const result = gitRaw(cwd, args, opts);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout).trim();
    throw new FactoryError(detail || `git ${args.join(" ")} failed`);
  }
  return result.stdout;
}

export function gitOk(cwd: string, args: string[]): boolean {
  return gitRaw(cwd, args).status === 0;
}

export function repoRoot(cwd: string): string {
  return git(cwd, ["rev-parse", "--show-toplevel"]).trim();
}

export function commonDir(repo: string): string {
  const out = git(repo, ["rev-parse", "--git-common-dir"]).trim();
  return path.resolve(repo, out);
}

export function resolveCommit(repo: string, spec: string): string {
  const result = gitRaw(repo, ["rev-parse", "--verify", `${spec}^{commit}`]);
  if (result.status !== 0) {
    throw new FactoryError(`unknown commit: ${spec}`);
  }
  return result.stdout.trim();
}

export function revParse(repo: string, spec: string): string {
  return git(repo, ["rev-parse", "--verify", spec]).trim();
}

export function treeOf(repo: string, commit: string): string {
  return revParse(repo, `${commit}^{tree}`);
}

export function isAncestor(repo: string, ancestor: string, descendant: string): boolean {
  return gitOk(repo, ["merge-base", "--is-ancestor", ancestor, descendant]);
}

export function mergeBase(repo: string, a: string, b: string): string {
  const result = gitRaw(repo, ["merge-base", a, b]);
  if (result.status !== 0) {
    throw new FactoryError("commit does not share history with main");
  }
  return result.stdout.trim();
}

export function revList(repo: string, range: string): string[] {
  const out = git(repo, ["rev-list", "--reverse", range]).trim();
  if (!out) return [];
  return out.split("\n");
}

export function commitFiles(repo: string, commit: string): string[] {
  const out = git(repo, [
    "diff-tree",
    "--no-commit-id",
    "--name-only",
    "-r",
    "-m",
    "--root",
    commit,
  ]).trim();
  if (!out) return [];
  return [...new Set(out.split("\n").filter(Boolean))];
}

export function listTree(repo: string, treeish: string): string[] {
  const out = git(repo, ["ls-tree", "-r", "--name-only", treeish]).trim();
  if (!out) return [];
  return out.split("\n");
}

export function blobId(repo: string, treeish: string, filePath: string): string | null {
  const result = gitRaw(repo, ["rev-parse", "-q", "--verify", `${treeish}:${filePath}`]);
  if (result.status !== 0) return null;
  return result.stdout.trim();
}

export function showFile(repo: string, treeish: string, filePath: string): string | null {
  const result = gitRaw(repo, ["show", `${treeish}:${filePath}`]);
  if (result.status !== 0) return null;
  return result.stdout;
}

export function identity(repo: string): { name: string; email: string } {
  const name = gitRaw(repo, ["config", "user.name"]).stdout.trim();
  const email = gitRaw(repo, ["config", "user.email"]).stdout.trim();
  if (!name || !email) {
    throw new FactoryError("git user.name and user.email must be set in the repository");
  }
  return { name, email };
}

export function commitTree(
  repo: string,
  tree: string,
  parents: string[],
  message: string,
  date: string,
): string {
  const { name, email } = identity(repo);
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: name,
    GIT_AUTHOR_EMAIL: email,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: name,
    GIT_COMMITTER_EMAIL: email,
    GIT_COMMITTER_DATE: date,
  };
  const args = ["commit-tree", tree];
  for (const parent of parents) args.push("-p", parent);
  args.push("-m", message);
  return git(repo, args, { env }).trim();
}

export type WorktreeInfo = {
  path: string;
  head: string;
  branch: string | null;
};

export function worktrees(repo: string): WorktreeInfo[] {
  const out = git(repo, ["worktree", "list", "--porcelain"]);
  const blocks = out.split("\n\n").map((block) => block.trim()).filter(Boolean);
  const list: WorktreeInfo[] = [];
  for (const block of blocks) {
    let wtPath = "";
    let head = "";
    let branch: string | null = null;
    for (const line of block.split("\n")) {
      if (line.startsWith("worktree ")) wtPath = line.slice("worktree ".length);
      else if (line.startsWith("HEAD ")) head = line.slice("HEAD ".length);
      else if (line.startsWith("branch ")) branch = line.slice("branch ".length);
    }
    if (wtPath) list.push({ path: wtPath, head, branch });
  }
  return list;
}

export function mainWorktree(repo: string): WorktreeInfo | null {
  return worktrees(repo).find((wt) => wt.branch === "refs/heads/main") ?? null;
}

export function branchCheckedOutAt(repo: string, branch: string): string | null {
  const ref = branch.startsWith("refs/") ? branch : `refs/heads/${branch}`;
  return worktrees(repo).find((wt) => wt.branch === ref)?.path ?? null;
}
