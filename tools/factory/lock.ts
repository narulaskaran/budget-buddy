import { DatabaseSync } from "node:sqlite";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { FactoryError } from "./gitutil.ts";

export type LockOwner = {
  pid: number;
  starttime: string;
  token: string;
};

// /proc/<pid>/stat field 22 is the process start time. A recycled pid has a
// different start time, so a live unrelated process is not treated as the holder.
export function processStarttime(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const end = stat.lastIndexOf(")");
    if (end < 0) return null;
    const fields = stat.slice(end + 2).split(" ");
    return fields[19] ?? null;
  } catch {
    return null;
  }
}

export function sameLiveProcess(owner: LockOwner): boolean {
  const starttime = processStarttime(owner.pid);
  if (starttime === null) return false;
  return starttime === owner.starttime;
}

export function readOwner(file: string): LockOwner | null {
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<LockOwner>;
    if (
      typeof parsed.pid !== "number" ||
      typeof parsed.starttime !== "string" ||
      typeof parsed.token !== "string"
    ) {
      return null;
    }
    return { pid: parsed.pid, starttime: parsed.starttime, token: parsed.token };
  } catch {
    return null;
  }
}

export function writeAtomic(file: string, contents: string): void {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp.${process.pid}.${randomUUID()}`;
  const fd = openSync(tmp, "w", 0o644);
  try {
    writeSync(fd, contents);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
}

function ownerPath(factoryDir: string): string {
  return path.join(factoryDir, "lock");
}

function dbPath(factoryDir: string): string {
  return path.join(factoryDir, "lock.db");
}

// The sqlite exclusive transaction is the real mutex: the kernel drops it when
// the holder dies, including after pid reuse. The owner file records pid and
// start time so a leftover file from a dead process can be replaced safely.
// Only the process that holds the sqlite lock may replace that file, so two
// waiters cannot both steal it.
export function acquireLock(factoryDir: string, busyMs = 120_000): () => void {
  mkdirSync(factoryDir, { recursive: true });
  const db = new DatabaseSync(dbPath(factoryDir));
  db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(busyMs))}`);
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (err) {
    db.close();
    const owner = readOwner(ownerPath(factoryDir));
    const who =
      owner && sameLiveProcess(owner)
        ? `pid ${owner.pid}`
        : owner
          ? `stale pid ${owner.pid}`
          : "another process";
    const detail = err instanceof Error ? err.message : String(err);
    throw new FactoryError(`merge lock held by ${who}: ${detail}`);
  }

  const starttime = processStarttime(process.pid);
  if (!starttime) {
    db.exec("ROLLBACK");
    db.close();
    throw new FactoryError("cannot read this process start time");
  }

  const owner: LockOwner = {
    pid: process.pid,
    starttime,
    token: randomUUID(),
  };
  writeAtomic(ownerPath(factoryDir), `${JSON.stringify(owner)}\n`);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = readOwner(ownerPath(factoryDir));
    if (current && current.token === owner.token) {
      try {
        unlinkSync(ownerPath(factoryDir));
      } catch {
        // The next holder overwrites a leftover file.
      }
    }
    try {
      db.exec("ROLLBACK");
    } catch {
      // Connection close still drops the sqlite lock.
    }
    db.close();
  };
}
