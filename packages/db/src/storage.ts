import { basename, dirname, join } from "node:path";
import { randomUUIDv7 } from "node:crypto";
import { Worker } from "node:worker_threads";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { open, type Db, durable } from "./database.ts";
import { loadKey, verifyKey, digest } from "./secrets.ts";
import { retype } from "./typing.ts";
import { seedStarterCategories } from "./starter.ts";
import { clearStage, flush } from "./files.ts";
import {
  describeFailure,
  hasToday,
  overview,
  readCopies,
  retention,
  type Attempt,
} from "./backups.ts";

export type Paths = { file: string; backups: string; secret?: string };
export function migrations(dir = join(import.meta.dirname, "../migrations")) {
  return readdirSync(dir)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort()
    .map((name, i) => {
      if (Number(name.split("_")[0]) !== i)
        throw Error("Missing migration before " + name);
      return { name, sql: readFileSync(join(dir, name), "utf8") };
    });
}
function inspect(db: Db) {
  if (
    db.pragma("integrity_check", { simple: true }) !== "ok" ||
    (db.pragma("foreign_key_check") as unknown[]).length
  )
    throw Error("Database integrity check failed");
}
function using<T>(file: string, fn: (db: Db) => T, readonly = false) {
  const db = open(file, readonly);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}
function version(db: Db, count: number) {
  const v = Number(db.pragma("user_version", { simple: true }));
  if (v > count)
    throw Error("Database is newer than this app. Upgrade Budget Buddy.");
  if (v < 0 || (!v && db.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get()))
    throw Error("Unrecognized database version");
  return v;
}
function publish(temp: string, destination: string) {
  flush(temp);
  // Nothing is written, so the copy stays one plain file that opens anywhere.
  // Not opened read only: SQLite then passes over broken CHECK constraints.
  const copy = open(temp, false, false);
  try {
    inspect(copy);
  } finally {
    copy.close();
  }
  chmodSync(temp, 0o600);
  renameSync(temp, destination);
  flush(dirname(destination));
}
const folderFor = (paths: Paths) => join(paths.backups, basename(paths.file));
function retain(folder: string, published: string, now: Date) {
  for (const file of retention(readCopies(folder), now).remove)
    if (file !== published) unlinkSync(join(folder, file));
}
function failure(path: string, error: unknown) {
  const cause = error instanceof Error ? error.message : String(error);
  const code =
    error instanceof Error && "code" in error ? String(error.code) : "";
  const hint =
    /^(EEXIST|EACCES|EPERM|ENOENT|ENOTDIR|EISDIR|EROFS|ENOSPC|EDQUOT|SQLITE_(FULL|READONLY|CANTOPEN|IOERR))/.test(
      code,
    )
      ? ". Check directory permissions and free disk space."
      : "";
  return Error(path + " — " + cause + hint, { cause: error });
}
export function backup(
  db: Db,
  paths: Paths,
  now = new Date(),
  upgrade = false,
) {
  const folder = folderFor(paths);
  const name =
    (upgrade ? "pre-migration-" : "") +
    now.toISOString().replace(/[:.]/g, "-") +
    "-" +
    randomUUIDv7() +
    ".db";
  const dest = join(folder, name),
    temp = dest + ".tmp";
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    // Serialize cleanup and publication across the server and CLI.
    return using(folder + ".lock", (lock) => {
      lock.exec("BEGIN IMMEDIATE");
      for (const file of readdirSync(folder))
        if (file.endsWith(".tmp")) clearStage(join(folder, file));
      try {
        db.prepare("VACUUM INTO ?").run(temp);
        publish(temp, dest);
        retain(folder, name, now);
        return dest;
      } finally {
        clearStage(temp);
      }
    });
  } catch (error) {
    throw failure(folder, error);
  }
}
function backupInWorker(paths: Paths, now: Date) {
  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(new URL("./backup-worker.ts", import.meta.url), {
      // Not the parent's flags: some, such as --input-type, stop a file worker.
      execArgv: [],
      // The worker copies the file; it has no use for the key.
      workerData: {
        paths: { file: paths.file, backups: paths.backups },
        now: now.getTime(),
      },
    });
    let result: { file?: string; message?: string; why?: string } = {
      message: "Backup worker stopped",
    };
    worker.once("message", (sent: typeof result) => (result = sent));
    worker.once("error", reject);
    // Settled only once the worker has let go of the database.
    worker.once("exit", () => {
      if (result.file) resolve(result.file);
      else reject(Object.assign(Error(result.message), { why: result.why }));
    });
  });
}
// Kept beside the database: the backup folder may be the thing that's broken.
function attempts(paths: Paths) {
  const file = join(dirname(paths.file), "backup-status.json");
  let last: Attempt | null = null;
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"));
    if (typeof saved?.ok === "boolean" && typeof saved.at === "string")
      last = {
        ok: saved.ok,
        at: saved.at,
        message: typeof saved.message === "string" ? saved.message : null,
      };
  } catch {
    // No record yet, or an unreadable one. The copies themselves still show.
  }
  function record(ok: boolean, at: Date, message: string | null) {
    last = { ok, at: at.toISOString(), message };
    try {
      writeFileSync(file + ".tmp", JSON.stringify(last), { mode: 0o600 });
      renameSync(file + ".tmp", file);
    } catch {
      // A full disk. The result is still held until the server stops.
    }
  }
  return {
    last: () => last,
    /** Runs a backup and remembers how it went. */
    async of<T>(now: Date, run: () => Promise<T>): Promise<T> {
      try {
        const result = await run();
        record(true, now, null);
        return result;
      } catch (error) {
        const why = (error as { why?: string }).why;
        record(false, now, why ?? describeFailure(error));
        throw error;
      }
    },
  };
}
// Separate SQLite lock survives database replacement and is released by the OS
// on a crash, including SIGKILL inside a migration.
function acquire(paths: Paths) {
  try {
    return acquireLock(paths);
  } catch (error) {
    throw failure(paths.file, error);
  }
}
function acquireLock(paths: Paths) {
  mkdirSync(dirname(paths.file), { recursive: true });
  const lock = open(paths.file + ".lock");
  try {
    lock.pragma("busy_timeout=0");
    lock.exec("BEGIN IMMEDIATE");
    return lock;
  } catch {
    lock.close();
    throw Error("Database in use. Stop the server first.");
  }
}
function copySnapshot(source: string, target: string) {
  for (const end of ["", "-wal"]) {
    if (end && !existsSync(source + end)) continue;
    copyFileSync(source + end, target + end);
    chmodSync(target + end, 0o600);
  }
}
function checkpoint(file: string) {
  using(file, (db) => {
    if (db.pragma("wal_checkpoint(TRUNCATE)", { simple: true }) !== 0)
      throw Error("Database in use");
  });
}
function install(stage: string, file: string, savedAside = false) {
  // Only touch live sidecars once the replacement is fully checked and durable.
  checkpoint(stage);
  flush(stage);
  if (
    existsSync(file) &&
    existsSync(file + "-wal") &&
    statSync(file + "-wal").size
  )
    try {
      checkpoint(file);
    } catch (error) {
      if (!savedAside) throw error;
      console.warn(
        "Could not checkpoint damaged database. Original database and WAL saved separately.",
      );
    }
  // A wipe may have left sidecars without a main file. Never replay them
  // against a replacement. Any live WAL has already been checkpointed.
  for (const suffix of ["-shm", "-wal", "-journal"])
    if (existsSync(file + suffix)) unlinkSync(file + suffix);
  renameSync(stage, file);
  flush(dirname(file));
}
/** Brings the database up to `steps`, atomically. Run it only under the lock,
 * or, as the upgrade rehearsal does, on a database nothing else can reach. */
export function migrate(
  paths: Paths,
  key: Buffer,
  steps: ReturnType<typeof migrations>,
) {
  const { file } = paths;
  const stage = file + ".stage";
  clearStage(stage);
  const present = existsSync(file) && statSync(file).size > 0;
  if (present) {
    const current = using(
      file,
      (db) => {
        const v = version(db, steps.length);
        if (v) verifyKey(db, key);
        return v;
      },
      true,
    );
    if (current === steps.length) return;
    copySnapshot(file, stage);
  }
  try {
    using(stage, (db) => {
      const start = version(db, steps.length);
      if (start > 0) backup(db, paths, new Date(), true);
      for (const [i, step] of steps.entries()) {
        if (i < start) continue;
        try {
          durable(db, () => {
            db.exec(step.sql);
            if (i === 0) db.exec("INSERT INTO settings DEFAULT VALUES");
            if (i === 0)
              db.prepare("INSERT INTO key_check VALUES(?)").run(digest(key));
            db.pragma("user_version=" + (i + 1));
          });
          inspect(db);
          verifyKey(db, key);
        } catch (error) {
          throw Error(
            "Migration " +
              step.name +
              " failed. Original database kept. " +
              failure(file, error).message,
            { cause: error },
          );
        }
      }
    });
    install(stage, file);
  } finally {
    clearStage(stage);
  }
}
export function start(paths: Paths, steps = migrations(), fresh = false) {
  const lock = acquire(paths);
  try {
    const missing = !existsSync(paths.file) || !statSync(paths.file).size;
    if (missing && existsSync(paths.file + "-wal"))
      throw Error(
        "Database missing but a WAL remains. Save the WAL separately and restore a backup before starting.",
      );
    if (fresh && !missing) throw Error("A database already exists");
    if (
      missing &&
      !fresh &&
      ((existsSync(folderFor(paths)) &&
        readdirSync(folderFor(paths)).some((f) => f.endsWith(".db"))) ||
        existsSync(join(paths.backups, "incoming.db")))
    )
      throw Error(
        "Database missing but backups exist. Run docker compose run --rm app node apps/server/src/index.ts restore " +
          folderFor(paths) +
          "/FILE.db",
      );
    const key = loadKey(
      join(dirname(paths.file), "secret.key"),
      paths.secret,
      !existsSync(paths.file) || !statSync(paths.file).size,
    );
    migrate(paths, key, steps);
    const db = open(paths.file);
    // Types whatever an upgrade, a restore or an interrupted writer left.
    try {
      if (
        db
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE name='typing_guess_insert'",
          )
          .get()
      )
        retype(db);
      if (
        db
          .prepare(
            "SELECT 1 FROM pragma_table_info('category_groups') WHERE name='type'",
          )
          .get()
      )
        seedStarterCategories(db);
    } catch (error) {
      db.close();
      throw error;
    }
    const status = attempts(paths);
    // One copy at a time. One asked for meanwhile runs afterwards, so it holds
    // whatever was written before it was asked for.
    let queue: Promise<unknown> = Promise.resolve();
    const queued = <T>(job: () => Promise<T>) => {
      const next = queue.then(job);
      queue = next.catch(() => {});
      return next;
    };
    const copy = (now: Date) =>
      status.of(now, () => backupInWorker(paths, now));
    return {
      db,
      key,
      /** Today's copy, if there isn't one yet. */
      daily: (now = new Date()) =>
        queued(async () =>
          hasToday(folderFor(paths), now) ? undefined : copy(now),
        ),
      backup: (now = new Date()) => queued(() => copy(now)),
      /** Resolves when no copy is being made. */
      idle: () => queue.then(() => {}),
      backups: (now = new Date()) =>
        overview(folderFor(paths), status.last(), now),
      close() {
        db.close();
        lock.close();
      },
    };
  } catch (error) {
    lock.close();
    throw failure(paths.file, error);
  }
}

const BEFORE_RESTORE =
  "From before the restore: this bank was linked after the backup was made. " +
  "Its slot stays counted.";
/** Slots are for life, so those the backup lacks are carried into it. */
function keepSlots(stage: string, replaced: string | undefined) {
  const check = () =>
    console.warn(
      "Could not read the replaced database's slot records. Check Plaid's dashboard for the number of Items used.",
    );
  if (!replaced) return check();
  type Row = Record<string, string | null>;
  let rows: Row[];
  try {
    rows = using(replaced, (db) =>
      db
        .prepare(
          `SELECT s.id slot, s.created_at, c.id, c.environment, c.institution_id,
           c.name, c.connection_state state
           FROM connection_slots s JOIN connections c ON c.id=s.connection_id`,
        )
        .all(),
    ) as Row[];
  } catch {
    return check();
  }
  using(stage, (db) =>
    durable(db, () => {
      const has = db.prepare(
        "SELECT 1 FROM connection_slots WHERE connection_id=?",
      );
      for (const row of rows) {
        if (has.get(row.id)) continue;
        // No token comes with it, so it can only be shown, not synced.
        db.prepare(
          `INSERT OR IGNORE INTO connections(id,environment,institution_id,name,connection_state,error)
           VALUES(@id,@environment,@institution_id,@name,
             CASE @state WHEN 'removed' THEN 'removed' ELSE 'unresolved' END,@error)`,
        ).run({ ...row, error: BEFORE_RESTORE });
        db.prepare(
          "INSERT INTO connection_slots(id,connection_id,created_at) VALUES(?,?,?)",
        ).run(row.slot, row.id, row.created_at);
      }
    }),
  );
}

export function restore(paths: Paths, source: string) {
  const lock = acquire(paths);
  const stage = paths.file + ".stage";
  try {
    clearStage(stage);
    const key = loadKey(join(dirname(paths.file), "secret.key"), paths.secret);
    copySnapshot(source, stage);
    using(stage, (db) => {
      inspect(db);
      // An emptied file is a sound database with nothing in it.
      if (!version(db, migrations().length))
        throw Error("Database integrity check failed: the file holds nothing");
      verifyKey(db, key);
      durable(db, () => {
        db.exec("UPDATE settings SET epoch=uuid7()");
      });
    });
    let aside: string | undefined;
    if (existsSync(paths.file)) {
      aside = paths.file + ".before-" + randomUUIDv7();
      copySnapshot(paths.file, aside);
      flush(aside);
      if (existsSync(aside + "-wal")) flush(aside + "-wal");
      flush(dirname(aside));
    }
    keepSlots(stage, aside && paths.file);
    install(stage, paths.file, !!aside);
    return aside;
  } catch (error) {
    const damaged =
      error instanceof Error &&
      /integrity|malformed|not a database/i.test(error.message);
    throw failure(
      paths.file + " from " + source,
      damaged
        ? Error(
            "This backup is damaged and was not restored. Your database is unchanged; choose another backup. " +
              (error as Error).message,
            { cause: error },
          )
        : error,
    );
  } finally {
    clearStage(stage);
    lock.close();
  }
}
