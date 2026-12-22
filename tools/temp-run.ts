import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const OWNER_FILE = ".owner";
const RUN_DIR_RE = /^run-(\d+)-/;

export type RunDir = {
  dir: string;
  root: string;
  leftoverEntries(): string[];
  remove(): void;
};

export type TaggedProcess = {
  pid: number;
  cmdline: string;
};

/**
 * Returns a disk-backed root directory for temporary test and tool data.
 * Avoids `/tmp`, which can be mounted on tmpfs (memory).
 */
export function diskTmpRoot(): string {
  const explicit = process.env.BUDGET_BUDDY_TMP_ROOT?.trim();
  let root: string;
  if (explicit) {
    root = path.resolve(explicit);
  } else {
    const envTmp = process.env.TMPDIR?.trim();
    const resolvedTmp = envTmp ? path.resolve(envTmp) : "";
    if (
      resolvedTmp &&
      resolvedTmp !== "/tmp" &&
      !resolvedTmp.startsWith("/tmp/")
    ) {
      root = path.join(resolvedTmp, "budget-buddy-tmp");
    } else {
      root = path.join(homedir(), ".cache", "budget-buddy-tmp");
    }
  }
  mkdirSync(root, { recursive: true });
  return root;
}

/** Linux `/proc/<pid>/stat` process start time (field 22) to guard against PID reuse. */
export function procStartTime(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const closeParen = stat.lastIndexOf(")");
    if (closeParen < 0) return null;
    const fields = stat
      .slice(closeParen + 2)
      .trim()
      .split(/\s+/);
    // Field 3 is fields[0], so field 22 (starttime) is fields[19].
    return fields[19] ?? null;
  } catch {
    return null;
  }
}

export function isPidAlive(
  pid: number,
  expectedStart?: string | null,
): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
    if (code === "ESRCH") return false;
    // EPERM means the process exists (owned by another user).
  }
  if (expectedStart) {
    const actual = procStartTime(pid);
    if (actual !== null && actual !== expectedStart) return false;
  }
  return true;
}

/** Removes stale `run-<pid>-*` directories whose owner process is no longer running. */
export function sweepStaleRuns(root = diskTmpRoot()): string[] {
  if (!existsSync(root)) return [];
  const removed: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const match = RUN_DIR_RE.exec(entry.name);
    if (!match) continue;
    const full = path.join(root, entry.name);
    let pid = Number(match[1]);
    let startTime: string | null = null;
    try {
      const meta = JSON.parse(
        readFileSync(path.join(full, OWNER_FILE), "utf8"),
      ) as { pid?: unknown; startTime?: unknown };
      if (typeof meta.pid === "number") pid = meta.pid;
      if (typeof meta.startTime === "string") startTime = meta.startTime;
    } catch {
      // Fall back to PID encoded in the directory name.
    }
    if (pid === process.pid) continue;
    if (!isPidAlive(pid, startTime)) {
      try {
        rmSync(full, { recursive: true, force: true });
        removed.push(entry.name);
      } catch {
        // Another sweeper may have removed it concurrently.
      }
    }
  }
  return removed;
}

/** Creates one parent folder for a run, sweeping dead runs first. */
export function createRunDir(kind = "run", root = diskTmpRoot()): RunDir {
  sweepStaleRuns(root);
  const safeKind = kind.replace(/[^a-zA-Z0-9_-]/g, "");
  const name = `run-${process.pid}-${safeKind}-${randomBytes(4).toString("hex")}`;
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, OWNER_FILE),
    JSON.stringify({
      pid: process.pid,
      startTime: procStartTime(process.pid),
      kind: safeKind,
      createdAt: Date.now(),
    }),
  );
  return {
    dir,
    root,
    leftoverEntries() {
      if (!existsSync(dir)) return [];
      return readdirSync(dir)
        .filter((e) => e !== OWNER_FILE)
        .sort();
    },
    remove() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

let fallbackRun: RunDir | null = null;
let fallbackHooked = false;

function cleanupFallbackRun() {
  if (!fallbackRun) return;
  const current = fallbackRun;
  fallbackRun = null;
  current.remove();
}

/**
 * Allocates a temporary subdirectory inside the current run's disk-backed folder
 * (`BUDGET_BUDDY_RUN_TMP`), or a process-scoped fallback folder deleted on exit.
 */
export function makeTempDir(prefix: string): string {
  const inherited = process.env.BUDGET_BUDDY_RUN_TMP?.trim();
  let parent: string;
  if (inherited) {
    parent = inherited;
    mkdirSync(parent, { recursive: true });
  } else {
    if (!fallbackRun) {
      fallbackRun = createRunDir("proc");
      if (!fallbackHooked) {
        fallbackHooked = true;
        process.once("exit", cleanupFallbackRun);
      }
    }
    parent = fallbackRun.dir;
  }
  return mkdtempSync(path.join(parent, prefix));
}

export function newRunTag(kind: string): string {
  const safeKind = kind.replace(/[^a-zA-Z0-9_-]/g, "");
  return `bb-${safeKind}-${process.pid}-${randomBytes(4).toString("hex")}`;
}

/**
 * Finds running processes whose environment carries `<envKey>=<tag>` (Linux `/proc`).
 * Never includes the current process or any PID in `excludePids`.
 */
export function findTaggedProcesses(
  tag: string,
  excludePids: ReadonlySet<number> = new Set(),
  envKey = "BB_RUN_TAG",
): TaggedProcess[] {
  if (!tag || !existsSync("/proc")) return [];
  const needle = Buffer.from(`${envKey}=${tag}`);
  const found: TaggedProcess[] = [];
  let entries: string[];
  try {
    entries = readdirSync("/proc");
  } catch {
    return [];
  }
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    if (pid === process.pid || excludePids.has(pid)) continue;
    try {
      const env = readFileSync(`/proc/${pid}/environ`);
      let idx = env.indexOf(needle);
      let matched = false;
      while (idx >= 0) {
        const beforeOk = idx === 0 || env[idx - 1] === 0;
        const afterIdx = idx + needle.length;
        const afterOk = afterIdx === env.length || env[afterIdx] === 0;
        if (beforeOk && afterOk) {
          matched = true;
          break;
        }
        idx = env.indexOf(needle, idx + 1);
      }
      if (!matched) continue;
      let cmdline = "";
      try {
        cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8")
          .replace(/\0+/g, " ")
          .trim();
      } catch {
        // Process may have exited between reads.
      }
      found.push({ pid, cmdline });
    } catch {
      // Permission denied (other users) or process exited.
    }
  }
  return found;
}

function collectDescendants(rootPid: number): number[] {
  if (!existsSync("/proc")) return [];
  const childrenByParent = new Map<number, number[]>();
  let entries: string[];
  try {
    entries = readdirSync("/proc");
  } catch {
    return [];
  }
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const closeParen = stat.lastIndexOf(")");
      if (closeParen < 0) continue;
      const fields = stat
        .slice(closeParen + 2)
        .trim()
        .split(/\s+/);
      // Field 4 (ppid) is fields[1].
      const ppid = Number(fields[1]);
      if (!Number.isInteger(ppid) || ppid <= 0) continue;
      const list = childrenByParent.get(ppid);
      if (list) list.push(pid);
      else childrenByParent.set(ppid, [pid]);
    } catch {
      // Process exited.
    }
  }
  const descendants: number[] = [];
  const stack = [...(childrenByParent.get(rootPid) ?? [])];
  const seen = new Set<number>([rootPid, process.pid]);
  while (stack.length) {
    const pid = stack.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);
    descendants.push(pid);
    for (const child of childrenByParent.get(pid) ?? []) stack.push(child);
  }
  return descendants;
}

function sigkill(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

/** Kills every process carrying `<envKey>=<tag>` (fallback when systemd is absent). */
export function killTaggedProcesses(
  tag: string,
  excludePids: ReadonlySet<number> = new Set(),
  envKey = "BB_RUN_TAG",
): TaggedProcess[] {
  const killed: TaggedProcess[] = [];
  const seen = new Set<number>();
  for (let pass = 0; pass < 3; pass++) {
    const alive = findTaggedProcesses(tag, excludePids, envKey);
    if (!alive.length) break;
    for (const p of alive) {
      if (!seen.has(p.pid)) {
        seen.add(p.pid);
        killed.push(p);
      }
      try {
        process.kill(-p.pid, "SIGKILL");
      } catch {
        // Not a process group leader.
      }
      sigkill(p.pid);
    }
  }
  return killed;
}

/**
 * Kills a spawned process, its process group, all `/proc` descendants, and any
 * detached process tagged with `<envKey>=<tag>`.
 */
export function killProcessTree(
  rootPid: number | undefined,
  tag?: string,
  envKey = "BB_RUN_TAG",
): void {
  if (rootPid) {
    for (const pid of collectDescendants(rootPid)) sigkill(pid);
    try {
      process.kill(-rootPid, "SIGKILL");
    } catch {
      // Ignore if not a group leader or already gone.
    }
    sigkill(rootPid);
  }
  if (tag) killTaggedProcesses(tag, new Set(), envKey);
}

/**
 * Verifies a run left behind neither tagged processes nor folders inside `run`.
 * Always cleans up any detected leftovers so the machine stays clean, then throws
 * a clear error naming everything that leaked.
 */
export function assertNoLeftovers(
  run: RunDir,
  tag: string,
  excludePids: ReadonlySet<number> = new Set(),
  envKey = "BB_RUN_TAG",
  ignoreProcess?: (proc: TaggedProcess) => boolean,
): void {
  const found = findTaggedProcesses(tag, excludePids, envKey).filter(
    (p) => !ignoreProcess?.(p),
  );
  if (found.length) {
    for (const p of found) {
      try {
        process.kill(-p.pid, "SIGKILL");
      } catch {
        // Not a process group leader.
      }
      sigkill(p.pid);
    }
  }
  const strayDirs = run.leftoverEntries();
  run.remove();
  const problems: string[] = [];
  if (found.length) {
    problems.push(
      `left ${found.length} process(es) running: ${found.map((p) => `${p.pid} (${p.cmdline || "unknown"})`).join(", ")}`,
    );
  }
  if (strayDirs.length) {
    problems.push(
      `left ${strayDirs.length} temporary folder(s) behind: ${strayDirs.join(", ")}`,
    );
  }
  if (problems.length) {
    throw new Error(`Test run leftovers detected: ${problems.join("; ")}`);
  }
}
