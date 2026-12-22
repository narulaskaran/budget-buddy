// What the backup folder holds, which copies are kept, and whether to worry.
// Holds no secrets and never opens a database.
import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";

export const KEEP = { days: 7, weeks: 4, upgrades: 3, damagedDays: 7 };
/** A good copy older than this means the daily backup has stopped. */
export const OLD_AFTER_HOURS = 48;

export type Kept = "daily" | "weekly" | "upgrade" | "extra";
export type Copy = {
  name: string;
  at: Date;
  upgrade: boolean;
  damaged: boolean;
};

const DAY = 86_400_000;
// Days and weeks follow the server's TZ.
export const localDay = (date: Date) =>
  Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;

/**
 * Which copies to keep and which to delete. Days are counted among the copies
 * there are, not back from today, so time with the server off deletes nothing.
 * Damaged and future copies take no one's place, so the newest good copy is
 * always the first of its day or of the upgrades, and is never removed.
 * `copies` may come in any order.
 */
export function retention(copies: readonly Copy[], now: Date) {
  const keep = new Map<string, Kept>(),
    remove: string[] = [];
  const days = new Set<number>(),
    weeks = new Set<number>();
  let upgrades = 0;
  const sorted = [...copies].sort((a, b) => b.at.getTime() - a.at.getTime());
  const firstOfDay = new Map(
    sorted
      .filter((copy) => !copy.damaged && !copy.upgrade)
      .map((copy) => [localDay(copy.at), copy.name]),
  );
  const decide = (copy: Copy): Kept | undefined => {
    // Made while the clock was ahead: it takes no one's place.
    if (copy.at.getTime() - now.getTime() > DAY) return "extra";
    if (copy.damaged)
      return now.getTime() - copy.at.getTime() < KEEP.damagedDays * DAY
        ? "extra"
        : undefined;
    if (copy.upgrade)
      return ++upgrades <= KEEP.upgrades ? "upgrade" : undefined;
    const day = localDay(copy.at),
      week = Math.floor((day + 3) / 7);
    // A copy made just after a mistake must not replace the one from before it.
    if (days.has(day))
      return localDay(now) - day <= 1 && firstOfDay.get(day) === copy.name
        ? "extra"
        : undefined;
    days.add(day);
    if (days.size <= KEEP.days) return "daily";
    if (weeks.size < KEEP.weeks && !weeks.has(week)) {
      weeks.add(week);
      return "weekly";
    }
  };
  for (const copy of sorted) {
    const kept = decide(copy);
    if (kept) keep.set(copy.name, kept);
    else remove.push(copy.name);
  }
  return { keep, remove };
}

const pattern =
  /^(pre-migration-)?(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z-[a-f0-9-]+\.db$/;

export function parseName(name: string) {
  const match = pattern.exec(name);
  if (!match) return;
  const [, upgrade, hour, minute, second, ms] = match;
  const at = new Date(`${hour}:${minute}:${second}.${ms}Z`);
  if (Number.isNaN(at.getTime())) return;
  return { at, upgrade: Boolean(upgrade) };
}

/**
 * A cheap look at the header: truncated, emptied and overwritten files fail.
 * Restore runs the full integrity check.
 */
function looksDamaged(path: string, size: number) {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const header = Buffer.alloc(100);
    if (readSync(fd, header, 0, 100, 0) < 100) return true;
    if (header.toString("latin1", 0, 16) !== "SQLite format 3\0") return true;
    const page =
      header.readUInt16BE(16) === 1 ? 65536 : header.readUInt16BE(16);
    if (page < 512 || size % page) return true;
    const counted = header.readUInt32BE(24) === header.readUInt32BE(92);
    return counted && header.readUInt32BE(28) * page !== size;
  } catch {
    return true;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** The copies in one database's backup folder, newest first. */
export function readCopies(folder: string) {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const copies: (Copy & { sizeBytes: number })[] = [];
  for (const name of names) {
    const parsed = parseName(name);
    if (!parsed) continue;
    const path = join(folder, name);
    let sizeBytes: number;
    try {
      sizeBytes = statSync(path).size;
    } catch {
      continue; // Retention removed it a moment ago.
    }
    copies.push({
      name,
      ...parsed,
      sizeBytes,
      damaged: looksDamaged(path, sizeBytes),
    });
  }
  return copies.sort((a, b) => b.at.getTime() - a.at.getTime());
}

/**
 * Whether the server still owes today a copy. It lists the folder and, for
 * today's files only, glances at the header, so a truncated one doesn't count.
 */
export function hasToday(folder: string, now: Date) {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return false; // The backup itself will say what's wrong.
  }
  return names.some((name) => {
    const parsed = parseName(name);
    if (!parsed || parsed.upgrade || localDay(parsed.at) !== localDay(now))
      return false;
    try {
      const path = join(folder, name);
      return !looksDamaged(path, statSync(path).size);
    } catch {
      return false;
    }
  });
}

export type Attempt = { ok: boolean; at: string; message: string | null };
export type Listed = {
  name: string;
  at: string;
  sizeBytes: number;
  upgrade: boolean;
  damaged: boolean;
  kept: Kept;
};
export type BackupOverview = {
  folder: string;
  items: Listed[];
  lastAttempt: Attempt | null;
  warning: "failed" | "missing" | "old" | null;
};

export function overview(
  folder: string,
  lastAttempt: Attempt | null,
  now: Date,
): BackupOverview {
  let copies: ReturnType<typeof readCopies> = [];
  let unreadable: Attempt | undefined;
  try {
    copies = readCopies(folder);
  } catch {
    unreadable = {
      ok: false,
      at: now.toISOString(),
      message:
        "The backup folder can't be read. Check that the app may open it.",
    };
  }
  const { keep } = retention(copies, now);
  const items = copies.map(({ name, at, sizeBytes, upgrade, damaged }) => ({
    name,
    at: at.toISOString(),
    sizeBytes,
    upgrade,
    damaged,
    // The next backup removes what retention would not keep.
    kept: keep.get(name) ?? ("extra" as const),
  }));
  const latest = items.find((item) => !item.damaged) ?? null;
  const attempt = unreadable ?? lastAttempt;
  // A later good copy, say from the command line, answers an earlier failure.
  const failed = attempt && !attempt.ok && !(latest && latest.at > attempt.at);
  const warning = failed
    ? "failed"
    : !latest
      ? "missing"
      : now.getTime() - Date.parse(latest.at) > OLD_AFTER_HOURS * 3_600_000
        ? "old"
        : null;
  return { folder, items, lastAttempt: attempt, warning };
}

/** Why a backup failed, in plain words and without any path. */
export function describeFailure(error: unknown) {
  let code = "",
    text = "";
  for (let e = error; e instanceof Error; e = e.cause) {
    if ("code" in e) code = String(e.code);
    text = e.message;
  }
  return /^(ENOSPC|EDQUOT|SQLITE_FULL)/.test(code) || /disk is full/i.test(text)
    ? "The disk is full. Free some space, then back up again."
    : /^(EACCES|EPERM|EROFS|ENOENT|ENOTDIR|EEXIST|EISDIR|SQLITE_(READONLY|CANTOPEN))/.test(
          code,
        )
      ? "The backup folder can't be written to. Check that it exists and that the app may write there."
      : /^SQLITE_(CORRUPT|NOTADB)/.test(code) || /integrity/i.test(text)
        ? "The database failed its integrity check, so no copy was saved. Restore an earlier backup."
        : code.startsWith("SQLITE_BUSY")
          ? "The database was busy. Try again in a minute."
          : code.startsWith("SQLITE_IOERR")
            ? "The disk reported an error. Check the disk and its free space."
            : "The backup couldn't be written. The server log says why.";
}
