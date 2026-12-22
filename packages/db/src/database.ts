import SQLite from "better-sqlite3";
import { randomUUIDv7 } from "node:crypto";
export type Db = SQLite.Database;
/** `wal: false` leaves the file's journal mode as it is. */
export function open(
  path: string,
  readonly = false,
  wal = true,
  /** How long to wait for another writer. */
  timeout = 5000,
) {
  const db = new SQLite(path, { readonly, timeout });
  try {
    db.function("uuid7", () => randomUUIDv7());
    db.pragma("foreign_keys=ON");
    db.pragma("recursive_triggers=ON");
    if (!readonly && wal) {
      db.pragma("journal_mode=WAL");
      db.pragma("synchronous=NORMAL");
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function write<T>(
  db: Db,
  fn: () => T & (T extends PromiseLike<unknown> ? never : unknown),
) {
  if (fn.constructor.name === "AsyncFunction")
    throw Error("Use a synchronous write");
  return db
    .transaction(() => {
      const value = fn();
      if (value && typeof (value as { then?: unknown }).then === "function")
        throw Error("Use a synchronous write");
      return value;
    })
    .immediate();
}
export function durable(db: Db, fn: () => void) {
  if (db.inTransaction)
    throw Error("Durable commit requires its own transaction");
  const previous = db.pragma("synchronous", { simple: true });
  db.pragma("synchronous=FULL");
  try {
    write(db, fn);
  } finally {
    db.pragma("synchronous=" + previous);
  }
}
