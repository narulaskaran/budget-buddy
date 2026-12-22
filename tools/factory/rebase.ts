// Rebases a branch on main, settling the conflicts the config says are safe.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { loadConfig, type FactoryConfig } from "./config.ts";
import {
  FactoryError,
  commonDir,
  git,
  gitDir,
  gitNul,
  gitRaw,
  shellQuote,
  worktrees,
} from "./gitutil.ts";
import { acquireLock } from "./lock.ts";

const inRebase = (dir: string) =>
  existsSync(path.join(gitDir(dir), "rebase-merge"));

function rebasing(dir: string): string | null {
  if (!existsSync(dir) || !inRebase(dir)) return null;
  const file = path.join(gitDir(dir), "rebase-merge", "head-name");
  return readFileSync(file, "utf8").trim();
}

function conflicts(dir: string): Map<string, Map<number, string>> {
  const found = new Map<string, Map<number, string>>();
  for (const row of gitNul(dir, ["ls-files", "-u", "-z"])) {
    const tab = row.indexOf("\t");
    const [, blob, stage] = row.slice(0, tab).split(" ");
    const file = row.slice(tab + 1);
    const stages = found.get(file) ?? new Map<number, string>();
    stages.set(Number(stage), blob ?? "");
    found.set(file, stages);
  }
  return found;
}

function blobBytes(dir: string, blob: string | undefined): Buffer {
  if (!blob) return Buffer.alloc(0);
  const result = gitRaw(dir, ["cat-file", "blob", blob]);
  if (result.status !== 0) throw new FactoryError(result.stderr.trim());
  return result.stdout;
}

// Keeps both sides' lines, main's first.
function join(
  dir: string,
  file: string,
  stages: Map<number, string>,
  scratch: string,
): void {
  const inputs = [2, 1, 3].map((stage) => {
    const input = path.join(scratch, String(stage));
    writeFileSync(input, blobBytes(dir, stages.get(stage)));
    return input;
  });
  const merged = gitRaw(dir, ["merge-file", "-p", "--union", ...inputs]);
  if (merged.status !== 0) throw new FactoryError(merged.stderr.trim());
  writeFileSync(path.join(dir, file), merged.stdout);
}

function settle(dir: string, config: FactoryConfig, scratch: string): string[] {
  const real: string[] = [];
  for (const [file, stages] of conflicts(dir)) {
    if (config.rebase.regenerate.includes(file)) {
      // Any version will do: the command rewrites it afterwards.
      const blob = stages.get(3) ?? stages.get(2);
      if (blob) writeFileSync(path.join(dir, file), blobBytes(dir, blob));
      else rmSync(path.join(dir, file), { force: true });
    } else if (
      config.rebase.join.includes(file) &&
      stages.has(2) &&
      stages.has(3)
    ) {
      join(dir, file, stages, scratch);
    } else {
      real.push(file);
      continue;
    }
    git(dir, ["add", "-A", "--", file]);
  }
  return real;
}

function finishRebase(
  dir: string,
  config: FactoryConfig,
  scratch: string,
  again: string,
): void {
  while (inRebase(dir)) {
    const real = settle(dir, config, scratch);
    if (real.length > 0) {
      throw new FactoryError(
        [
          `conflicts in: ${real.join(", ")}`,
          `The rebase is open in ${dir}. Resolve and git add them, then run: ${again}`,
          `To give up: git -C ${shellQuote(dir)} rebase --abort`,
        ].join("\n"),
      );
    }
    const step = gitRaw(dir, [
      "-c",
      "rerere.enabled=false",
      "rebase",
      "--continue",
    ]);
    if (step.status === 0 || !inRebase(dir) || conflicts(dir).size > 0)
      continue;
    // A commit that only changed regenerated files can end up empty.
    if (gitRaw(dir, ["diff", "--cached", "--quiet"]).status === 0) {
      const skip = gitRaw(dir, ["rebase", "--skip"]);
      if (skip.status === 0 || conflicts(dir).size > 0) continue;
    }
    throw new FactoryError(`rebase stopped in ${dir}: ${step.stderr.trim()}`);
  }
}

function regenerate(dir: string, config: FactoryConfig): boolean {
  const { command, regenerate: files } = config.rebase;
  if (!command) return false;
  const run = spawnSync(command, {
    cwd: dir,
    shell: true,
    stdio: ["ignore", 2, 2],
  });
  if (run.status !== 0)
    throw new FactoryError(`regenerate command failed in ${dir}: ${command}`);
  const changed = files.filter(
    (file) =>
      gitNul(dir, ["status", "--porcelain", "-z", "--", file]).length > 0,
  );
  const others = gitNul(dir, [
    "diff",
    "-z",
    "--name-only",
    "--",
    ".",
    ...files.map((file) => `:(exclude,literal)${file}`),
  ]);
  if (others.length > 0) {
    throw new FactoryError(
      `regenerate command changed files that are not listed: ${others.join(", ")}`,
    );
  }
  if (changed.length === 0) return false;
  git(dir, ["add", "-A", "--", ...changed]);
  git(dir, ["commit", "-m", "Regenerate generated files", "--", ...changed]);
  return true;
}

export function runRebase(args: {
  repo: string;
  branch: string;
  configPath: string | null;
}): void {
  const config = loadConfig(args.repo, args.configPath);
  const ref = `refs/heads/${args.branch}`;
  if (
    args.branch === "main" ||
    gitRaw(args.repo, ["show-ref", "--verify", "--quiet", ref]).status !== 0
  )
    throw new FactoryError(`rebase needs a local branch other than main`);
  const factory = path.join(commonDir(args.repo), "factory");
  const release = acquireLock(factory, "rebase");
  const scratch = mkdtempSync(path.join(factory, "rebase-scratch-"));
  try {
    const own = path.join(
      factory,
      "worktrees",
      `rebase-${args.branch.replace(/[^A-Za-z0-9_.-]+/g, "-")}`,
    );
    const all = worktrees(args.repo);
    const open = all.find((wt) => rebasing(wt.path) === ref)?.path;
    let dir = open ?? all.find((wt) => wt.branch === ref)?.path;
    if (!dir) {
      mkdirSync(path.dirname(own), { recursive: true });
      git(args.repo, ["worktree", "add", own, args.branch]);
      dir = own;
    }
    if (!open) {
      if (
        gitNul(dir, ["status", "--porcelain", "-z", "-uno"]).length > 0 ||
        inRebase(dir)
      )
        throw new FactoryError(`${dir} has uncommitted work`);
      const start = gitRaw(dir, [
        "-c",
        "rerere.enabled=false",
        "rebase",
        "--no-update-refs",
        "main",
      ]);
      if (start.status !== 0 && !inRebase(dir))
        throw new FactoryError(`rebase failed: ${start.stderr.trim()}`);
    }
    finishRebase(
      dir,
      config,
      scratch,
      `node tools/factory/cli.ts rebase ${shellQuote(args.branch)}`,
    );
    const regenerated = regenerate(dir, config);
    const head = git(dir, ["rev-parse", "HEAD"]).trim();
    if (path.resolve(dir) === path.resolve(own))
      gitRaw(args.repo, ["worktree", "remove", "--force", own]);
    console.log(`rebased ${args.branch} ${head}`);
    if (regenerated) console.log("committed regenerated files");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    release();
  }
}
