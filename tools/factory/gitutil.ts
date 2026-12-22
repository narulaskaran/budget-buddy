import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";

export class FactoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FactoryError";
  }
}

export type GitResult = { status: number; stdout: Buffer; stderr: string };

const GIT_FLAGS = ["-c", "commit.gpgsign=false", "-c", "core.editor=true"];

export function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:@%+=,-]+$/.test(value)
    ? value
    : `'${value.replace(/'/g, "'\\''")}'`;
}

export function gitRaw(
  cwd: string,
  args: string[],
  opts?: { env?: NodeJS.ProcessEnv; input?: string | Buffer },
): GitResult {
  const result = spawnSync("git", [...GIT_FLAGS, ...args], {
    cwd,
    env: opts?.env ?? process.env,
    input: opts?.input,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error)
    throw new FactoryError(`git failed to start: ${result.error.message}`);
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? Buffer.alloc(0),
    stderr: (result.stderr ?? Buffer.alloc(0)).toString("utf8"),
  };
}

export function git(
  cwd: string,
  args: string[],
  opts?: { env?: NodeJS.ProcessEnv; input?: string | Buffer },
): string {
  const result = gitRaw(cwd, args, opts);
  if (result.status !== 0) {
    const detail =
      result.stderr.trim() || result.stdout.toString("utf8").trim();
    throw new FactoryError(detail || `git ${args.join(" ")} failed`);
  }
  return result.stdout.toString("utf8");
}

export function splitNul(buf: Buffer): string[] {
  if (buf.length === 0) return [];
  const text = buf.toString("utf8");
  const parts = text.split("\0");
  if (parts[parts.length - 1] === "") parts.pop();
  return parts;
}

export function gitNul(cwd: string, args: string[]): string[] {
  const result = gitRaw(cwd, args);
  if (result.status !== 0) {
    throw new FactoryError(
      result.stderr.trim() || `git ${args.join(" ")} failed`,
    );
  }
  return splitNul(result.stdout);
}

export function repoRoot(cwd: string): string {
  return git(cwd, ["rev-parse", "--show-toplevel"]).trim();
}

const commonDirCache = new Map<string, string>();
const gitDirCache = new Map<string, string>();

export function commonDir(repo: string): string {
  const cached = commonDirCache.get(repo);
  if (cached) return cached;
  const resolved = path.resolve(
    repo,
    git(repo, ["rev-parse", "--git-common-dir"]).trim(),
  );
  commonDirCache.set(repo, resolved);
  return resolved;
}

export function gitDir(repo: string): string {
  const cached = gitDirCache.get(repo);
  if (cached) return cached;
  const resolved = path.resolve(
    repo,
    git(repo, ["rev-parse", "--git-dir"]).trim(),
  );
  gitDirCache.set(repo, resolved);
  return resolved;
}

export function resolveCommit(repo: string, spec: string): string {
  const result = gitRaw(repo, ["rev-parse", "--verify", `${spec}^{commit}`]);
  if (result.status !== 0) throw new FactoryError(`unknown commit: ${spec}`);
  return result.stdout.toString("utf8").trim();
}

export function requireFullSha(spec: string): void {
  if (!/^[0-9a-f]{40}$/.test(spec)) {
    throw new FactoryError("merge requires the full 40-character commit id");
  }
}

export type TreeEntry = {
  mode: string;
  type: string;
  blob: string;
  path: string;
};

export function treeEntries(
  repo: string,
  treeish: string,
): Map<string, TreeEntry> {
  const rows = gitNul(repo, ["ls-tree", "-r", "-z", treeish]);
  const map = new Map<string, TreeEntry>();
  for (const row of rows) {
    const tab = row.indexOf("\t");
    if (tab < 0) continue;
    const meta = row.slice(0, tab).split(" ");
    const filePath = row.slice(tab + 1);
    map.set(filePath, {
      mode: meta[0] ?? "",
      type: meta[1] ?? "",
      blob: meta[2] ?? "",
      path: filePath,
    });
  }
  return map;
}

export function catFileBatch(
  repo: string,
  blobs: string[],
): Map<string, string> {
  const out = new Map<string, string>();
  const unique = [...new Set(blobs)];
  if (unique.length === 0) return out;
  const result = gitRaw(repo, ["cat-file", "--batch"], {
    input: `${unique.join("\n")}\n`,
  });
  if (result.status !== 0) {
    throw new FactoryError(
      result.stderr.trim() || "git cat-file --batch failed",
    );
  }
  const buf = result.stdout;
  let pos = 0;
  for (const requested of unique) {
    const nl = buf.indexOf(0x0a, pos);
    if (nl < 0) break;
    const header = buf.subarray(pos, nl).toString("utf8");
    pos = nl + 1;
    if (header.endsWith(" missing")) continue;
    const parts = header.split(" ");
    const size = Number(parts[2]);
    if (!Number.isInteger(size) || size < 0) {
      throw new FactoryError(`unexpected cat-file header: ${header}`);
    }
    out.set(requested, buf.subarray(pos, pos + size).toString("utf8"));
    pos += size + 1;
  }
  return out;
}

export function changedPaths(repo: string, commit: string): string[] {
  return gitNul(repo, [
    "diff-tree",
    "-z",
    "--no-commit-id",
    "--name-only",
    "--no-renames",
    "-r",
    "-m",
    "--root",
    commit,
  ]);
}

export function isBacklogPath(filePath: string): boolean {
  return filePath.startsWith("backlog/");
}

export function revList(repo: string, range: string): string[] {
  const out = git(repo, ["rev-list", "--reverse", range]).trim();
  return out ? out.split("\n") : [];
}

export function mergeBase(repo: string, a: string, b: string): string {
  const result = gitRaw(repo, ["merge-base", a, b]);
  if (result.status !== 0)
    throw new FactoryError("commit does not share history with main");
  return result.stdout.toString("utf8").trim();
}

export function showFile(
  repo: string,
  treeish: string,
  filePath: string,
): string | null {
  const result = gitRaw(repo, ["show", `${treeish}:${filePath}`]);
  if (result.status !== 0) return null;
  return result.stdout.toString("utf8");
}

export function identity(repo: string): { name: string; email: string } {
  const name = gitRaw(repo, ["config", "user.name"])
    .stdout.toString("utf8")
    .trim();
  const email = gitRaw(repo, ["config", "user.email"])
    .stdout.toString("utf8")
    .trim();
  if (!name || !email)
    throw new FactoryError(
      "git user.name and user.email must be set in the repository",
    );
  return { name, email };
}

export function commitTree(
  repo: string,
  tree: string,
  parents: string[],
  message: string,
): string {
  const { name, email } = identity(repo);
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: name,
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: name,
    GIT_COMMITTER_EMAIL: email,
  };
  const args = ["commit-tree", tree];
  for (const parent of parents) args.push("-p", parent);
  args.push("-m", message);
  return git(repo, args, { env }).trim();
}

export type WorktreeInfo = { path: string; branch: string | null };

export function worktrees(repo: string): WorktreeInfo[] {
  const out = git(repo, ["worktree", "list", "--porcelain"]);
  const list: WorktreeInfo[] = [];
  for (const block of out.split("\n\n")) {
    let wtPath = "";
    let branch: string | null = null;
    for (const line of block.split("\n")) {
      if (line.startsWith("worktree ")) wtPath = line.slice("worktree ".length);
      else if (line.startsWith("branch "))
        branch = line.slice("branch ".length);
    }
    if (wtPath) list.push({ path: wtPath, branch });
  }
  return list;
}

export function mainWorktree(repo: string): string | null {
  return (
    worktrees(repo).find((wt) => wt.branch === "refs/heads/main")?.path ?? null
  );
}

export function reportGitLocks(repo: string, worktree: string | null): void {
  const dirs = [commonDir(repo), gitDir(repo)];
  if (worktree) dirs.push(gitDir(worktree));
  const names = [
    "index.lock",
    "HEAD.lock",
    "ORIG_HEAD.lock",
    "refs/heads/main.lock",
  ];
  for (const dir of dirs) {
    for (const name of names) {
      const file = path.join(dir, name);
      if (existsSync(file)) {
        throw new FactoryError(
          `git lock file exists: ${file}. Another git process may be running, or a previous one was killed. The factory never deletes git lock files.`,
        );
      }
    }
  }
}

// The identity of a change: its patch, whitespace included, plus what a patch
// ID leaves out (modes, and the content of binary files).
export function patchId(repo: string, base: string, tip: string): string {
  const range = ["--no-renames", "--no-ext-diff", "--no-textconv", base, tip];
  const diff = gitRaw(repo, ["diff", "--full-index", ...range]);
  if (diff.status !== 0) throw new FactoryError(diff.stderr.trim());
  const id = git(repo, ["patch-id", "--verbatim"], {
    input: diff.stdout,
  }).split(/\s+/)[0];
  const binary = new Set(
    gitNul(repo, ["diff", "-z", "--numstat", ...range])
      .filter((row) => row.startsWith("-\t-\t"))
      .map((row) => row.slice(4)),
  );
  const raw = gitNul(repo, ["diff", "-z", "--raw", "--no-abbrev", ...range]);
  const rows: string[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [before, after, , blob, status] = (raw[i] ?? "").split(" ");
    const file = raw[i + 1] ?? "";
    rows.push(
      [before, after, status, file, binary.has(file) ? blob : ""].join(" "),
    );
  }
  const fingerprint = createHash("sha256")
    .update(rows.join("\n"))
    .digest("hex");
  return `${id ?? ""}:${fingerprint}`;
}
