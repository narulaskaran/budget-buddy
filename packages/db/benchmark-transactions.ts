// Timings and query plans for the transactions list, search, totals and bulk
// edit, on 100,000 rows. From the repository root with Node 24:
//   node packages/db/benchmark-transactions.ts [--plans]
import { randomUUIDv7 } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { write, type Db } from "./src/database.ts";
import { parseFilter } from "./src/filters.ts";
import { start } from "./src/storage.ts";
import {
  applyBulk,
  listTransactions,
  listTransactionsSql,
  matchingCount,
  transactionTotals,
} from "./src/transactions.ts";
import { retype } from "./src/typing.ts";

const ROWS = 100_000;
const showPlans = process.argv.includes("--plans");

let state = 11;
const random = (n: number) => {
  state = (Math.imul(state, 48271) >>> 0) % 2147483647;
  return state % n;
};
const day = (n: number) =>
  new Date(Date.UTC(2025, 0, 1) + n * 86400000).toISOString().slice(0, 10);

function build(db: Db) {
  const one = (sql: string, ...args: unknown[]) =>
    db
      .prepare(sql + " RETURNING id")
      .pluck()
      .get(...args) as string;
  const accounts = ["checking", "savings", "credit"].map((kind) =>
    one("INSERT INTO accounts(kind) VALUES(?)", kind),
  );
  const group = one("INSERT INTO category_groups(name) VALUES('Living')");
  const categories = Array.from({ length: 20 }, (_, i) =>
    one(
      "INSERT INTO categories(name,group_id) VALUES(?,?)",
      "category " + i,
      group,
    ),
  );
  const insert = db.prepare(
    `INSERT INTO transactions(id,account_id,date,amount_cents,merchant,description,category_id,spread_months)
 VALUES(?,?,?,?,?,?,?,?)`,
  );
  write(db, () => {
    for (let i = 0; i < ROWS; i++) {
      const merchant = i % 50 === 0 ? "Busy Market" : "merchant " + random(400);
      insert.run(
        randomUUIDv7(),
        accounts[random(accounts.length)],
        day(random(730)),
        i % 17 === 0 ? 2500 : -(100 + random(20000)),
        merchant,
        merchant + " purchase",
        i % 11 === 0 ? null : categories[random(categories.length)],
        i % 200 === 0 ? 3 : 1,
      );
    }
  });
  retype(db, { full: true });
  return { accounts, categories };
}

function time(label: string, fn: () => void, budgetMs: number) {
  fn();
  const started = performance.now();
  fn();
  const ms = performance.now() - started;
  console.log(
    label +
      ": " +
      ms.toFixed(1) +
      " ms (target " +
      budgetMs +
      " ms, allowed " +
      budgetMs * 5 +
      " ms)",
  );
  if (ms > budgetMs * 5)
    throw new Error(label + " took " + ms.toFixed(1) + " ms");
  return ms;
}

function plan(db: Db, label: string, sql: string, params: unknown[]) {
  const rows = db.prepare("EXPLAIN QUERY PLAN " + sql).all(...params) as {
    detail: string;
  }[];
  console.log("plan " + label + ":");
  for (const row of rows) console.log("  " + row.detail);
}

const dir = mkdtempSync(join(tmpdir(), "buddy-tx-bench-"));
try {
  const store = start({
    file: join(dir, "timing.db"),
    backups: join(dir, "backups"),
  });
  try {
    const { db } = store;
    console.time("seed 100,000");
    build(db);
    console.timeEnd("seed 100,000");
    db.exec("ANALYZE");

    const empty = parseFilter({});
    const search = parseFilter({ search: "Busy Market" });
    time("list", () => listTransactions(db, empty, { limit: 50 }), 50);
    time("search", () => listTransactions(db, search, { limit: 50 }), 50);
    time("totals", () => transactionTotals(db, empty), 100);
    time("search totals", () => transactionTotals(db, search), 100);

    const ids = db
      .prepare(
        "SELECT id FROM transactions WHERE deleted_at IS NULL ORDER BY date DESC, id LIMIT 1000",
      )
      .pluck()
      .all() as string[];
    time(
      "bulk edit 1,000",
      () =>
        applyBulk(db, { ids }, ids.length, {
          notes: "bench",
        }),
      1000,
    );

    if (showPlans) {
      const list = listTransactionsSql(empty, false);
      plan(db, "list", list.sql, [...list.params, 51]);
      const searched = listTransactionsSql(search, false);
      plan(db, "search list", searched.sql, [...searched.params, 51]);
      plan(
        db,
        "search",
        `SELECT t.id FROM transactions t
 WHERE t.id IN (SELECT t2.id FROM transaction_search JOIN transactions t2 ON t2.rowid=transaction_search.rowid WHERE transaction_search MATCH ?)
 ORDER BY t.date DESC, t.id ASC LIMIT 51`,
        ['"busy"* AND "market"*'],
      );
      plan(
        db,
        "totals",
        "SELECT count(DISTINCT transaction_id) FROM v_ledger_lines",
        [],
      );
      plan(
        db,
        "recent index",
        "SELECT id FROM transactions WHERE deleted_at IS NULL ORDER BY date DESC, id ASC LIMIT 51",
        [],
      );
    }
    console.log("matched", matchingCount(db, empty));
  } finally {
    store.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
