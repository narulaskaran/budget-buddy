import SQLite from "better-sqlite3";
import { randomUUIDv7 } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach } from "vitest";
import { makeTempDir } from "../../../tools/temp-run.ts";
import { open, type Db } from "../src/database.ts";
import { migrations, start } from "../src/storage.ts";

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

export function paths() {
  const dir = makeTempDir("buddy-");
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return { file: join(dir, "example.db"), backups: join(dir, "backups") };
}

let template: { fileBytes: Buffer; memBytes: Buffer; key: Buffer } | undefined;

function getTemplate() {
  if (template) return template;
  const dir = makeTempDir("buddy-tpl-");
  try {
    const file = join(dir, "example.db");
    const store = start({ file, backups: join(dir, "backups") });
    let memBytes: Buffer;
    let key: Buffer;
    try {
      store.db.pragma("journal_mode=DELETE");
      memBytes = store.db.serialize();
      key = Buffer.from(store.key);
    } finally {
      store.close();
    }
    template = {
      fileBytes: readFileSync(file),
      memBytes,
      key,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return template;
}

/** Real file-backed WAL database cloned from the migrated template. */
export function setup() {
  const tpl = getTemplate();
  const p = paths();
  writeFileSync(p.file, tpl.fileBytes);
  const db = open(p.file);
  const store = {
    db,
    key: Buffer.from(tpl.key),
    close() {
      db.close();
    },
  };
  cleanup.push(() => store.close());
  return store;
}

/** Fast in-memory database cloned from the migrated template, closed as soon as `fn` returns. */
export function withDb(fn: (db: Db) => void) {
  const { memBytes } = getTemplate();
  const db = new SQLite(memBytes);
  db.function("uuid7", () => randomUUIDv7());
  db.pragma("foreign_keys=ON");
  db.pragma("recursive_triggers=ON");
  try {
    fn(db);
  } finally {
    db.close();
  }
}

export function seed(db: Db) {
  const account = db
    .prepare("INSERT INTO accounts(kind) VALUES ('checking') RETURNING id")
    .pluck()
    .get();
  return () =>
    db
      .prepare(
        "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,'2024-02-29',-1234,'Café','Store') RETURNING id",
      )
      .pluck()
      .get(account) as string;
}

const SCHEDULED_STUB =
  "CREATE TABLE scheduled_charges(id text, deleted_at text, status text, matched_transaction_id text)";

/**
 * The first `count` migrations, for a database that today's code opens before
 * scheduled charges (0017). Drop `scheduled_charges` before upgrading it.
 */
export function stepsBefore(count: number) {
  return migrations()
    .slice(0, count)
    .map((step, i) =>
      i === count - 1
        ? { ...step, sql: `${step.sql};\n${SCHEDULED_STUB};` }
        : step,
    );
}

/** Runs today's code on a database from before migration 0010. */
export function asToday<T>(db: Db, run: () => T): T {
  db.exec(`ALTER TABLE recurrings ADD share_out_since text;
 ALTER TABLE settings ADD start_date text;
 ALTER TABLE transactions ADD has_splits integer NOT NULL DEFAULT 0;
 CREATE TABLE venmo_matches(transaction_id text, payment_id text);
 CREATE TABLE guesses(transaction_id text);
 ${SCHEDULED_STUB}`);
  try {
    return run();
  } finally {
    db.exec(`DROP TABLE guesses;
 DROP TABLE scheduled_charges;
 DROP TABLE venmo_matches;
 ALTER TABLE settings DROP COLUMN start_date;
 ALTER TABLE transactions DROP COLUMN has_splits;
 ALTER TABLE recurrings DROP COLUMN share_out_since`);
  }
}
