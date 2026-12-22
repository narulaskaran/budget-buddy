import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { start } from "../src/storage.ts";
import type { Db } from "../src/database.ts";
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});
export function paths() {
  const dir = mkdtempSync(join(tmpdir(), "buddy-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return { file: join(dir, "example.db"), backups: join(dir, "backups") };
}
export function setup() {
  const store = start(paths());
  cleanup.push(() => store.close());
  return store;
}
/** A database closed and removed as soon as `fn` returns, for loops of them. */
export function withDb(fn: (db: Db) => void) {
  const mark = cleanup.length;
  try {
    fn(setup().db);
  } finally {
    while (cleanup.length > mark) cleanup.pop()!();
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
