// Timings and query plans for typing and the ledger view, on 100,000 rows.
// From the repository root with Node 24:
//   node packages/db/benchmark-ledger.ts [friendly|busy|equal] [--plans]
import { randomUUIDv7 } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { write, type Db } from "./src/database.ts";
import {
  categoryTotals,
  ledgerRows,
  monthTotals,
  unansweredTotals,
} from "./src/ledger.ts";
import { start } from "./src/storage.ts";
import { retype } from "./src/typing.ts";

const ROWS = 100_000;
const DAYS = 730;
const shapes = ["friendly", "busy", "equal"] as const;
type Shape = (typeof shapes)[number];

let state = 7;
const random = (n: number) => {
  state = (Math.imul(state, 48271) >>> 0) % 2147483647;
  return state % n;
};
const day = (n: number) =>
  new Date(Date.UTC(2025, 0, 1) + n * 86400000).toISOString().slice(0, 10);

function build(db: Db, shape: Shape) {
  const one = (sql: string, ...args: unknown[]) =>
    db
      .prepare(sql + " RETURNING id")
      .pluck()
      .get(...args) as string;
  const accounts = ["checking", "savings", "credit"].map((kind) =>
    one("INSERT INTO accounts(kind) VALUES(?)", kind),
  );
  const group = one("INSERT INTO category_groups(name) VALUES('Living')");
  const categories = Array.from({ length: 30 }, (_, i) =>
    one(
      "INSERT INTO categories(name,group_id) VALUES(?,?)",
      "category " + i,
      group,
    ),
  );
  const recurring = one("INSERT INTO recurrings(name) VALUES('bill')");
  const insert = db.prepare(
    `INSERT INTO transactions(id,account_id,date,amount_cents,merchant,category_id,
 plaid_primary,plaid_detailed,spread_months) VALUES(?,?,?,?,?,?,?,?,?)`,
  );
  const row = (
    account: string,
    date: number,
    cents: number,
    merchant: string,
    plaid: string | null,
    detailed: string | null = null,
    spread = 1,
  ) => {
    const id = randomUUIDv7();
    insert.run(
      id,
      account,
      day(date),
      cents,
      merchant,
      categories[random(categories.length)],
      plaid,
      detailed,
      spread,
    );
    return id;
  };
  const merchant = () =>
    shape === "busy" ? "Maple Market" : "merchant " + random(400);
  const amount = () =>
    shape === "equal" ? [1000, 2500][random(2)]! : 100 + random(30000);

  /** One new purchase, refund or transfer; returns how many rows it took. */
  const event = (date: number): number => {
    const roll = random(100);
    const transfers = shape === "equal" ? 40 : 6;
    if (roll < transfers) {
      const cents = amount();
      row(
        accounts[0]!,
        date,
        -cents,
        "Own transfer",
        "TRANSFER_OUT",
        "TRANSFER_OUT_ACCOUNT_TRANSFER",
      );
      row(
        accounts[1]!,
        Math.min(DAYS, date + random(4)),
        cents,
        "Own transfer",
        "TRANSFER_IN",
        "TRANSFER_IN_ACCOUNT_TRANSFER",
      );
      return 2;
    }
    const refund = roll < transfers + (shape === "busy" ? 12 : 3);
    const id = row(
      accounts[shape === "busy" ? 2 : random(3)]!,
      date,
      refund ? (shape === "equal" ? 1000 : 100 + random(3000)) : -amount(),
      merchant(),
      shape === "equal" ? null : "GENERAL_MERCHANDISE",
      null,
      random(200) ? 1 : 12,
    );
    const extra = random(100);
    if (extra === 0) {
      const t = db
        .prepare("SELECT amount_cents FROM transactions WHERE id=?")
        .pluck()
        .get(id) as number;
      const split = db.prepare(
        "INSERT INTO transaction_splits(transaction_id,category_id,amount_cents) VALUES(?,?,?)",
      );
      split.run(id, categories[0], Math.trunc(t / 2));
      split.run(id, categories[1], t - Math.trunc(t / 2));
    } else if (extra === 1 && !refund)
      db.prepare(
        "INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents,matched_transaction_id) VALUES(?,?,?,?)",
      ).run(recurring, day(date), -100, id);
    return 1;
  };
  write(db, () => {
    for (let n = 0; n < ROWS;) n += event(Math.floor((n * DAYS) / ROWS));
  });
  return {
    accounts,
    categories,
    sync: (rows: number) =>
      write(db, () => {
        for (let n = 0; n < rows;) n += event(DAYS - random(5));
      }),
  };
}

function time(label: string, fn: () => unknown, runs = 5, limit?: number) {
  const took: number[] = [];
  let result: unknown;
  for (let i = 0; i < runs; i += 1) {
    const before = performance.now();
    result = fn();
    took.push(performance.now() - before);
  }
  took.sort((a, b) => a - b);
  const median = took[Math.floor(runs / 2)]!;
  const size = Array.isArray(result) ? ` (${result.length} lines)` : "";
  console.log(
    `  ${label.padEnd(40)} median ${median.toFixed(1).padStart(7)} ms  max ${took.at(-1)!.toFixed(1).padStart(7)} ms${size}${limit === undefined ? "" : took.at(-1)! < limit ? `  < ${limit} OK` : `  OVER ${limit}`}`,
  );
}

/** Runs `fn` and prints the query plan of each statement it prepared. */
function plans(db: Db, label: string, fn: (spy: Db) => unknown) {
  const seen = new Set<string>();
  const prepare = db.prepare.bind(db);
  db.prepare = ((sql: string) => {
    seen.add(sql);
    return prepare(sql);
  }) as Db["prepare"];
  try {
    fn(db);
  } finally {
    db.prepare = prepare as Db["prepare"];
  }
  console.log(`\nQuery plans: ${label}`);
  for (const sql of seen) {
    if (!/^\s*(SELECT|UPDATE|DELETE)/.test(sql)) continue;
    const explained = prepare("EXPLAIN QUERY PLAN " + sql);
    const positional = [...sql.matchAll(/\?/g)].map(() =>
      /date|merchant|account_id/.test(sql) ? "2026-03-01" : "1",
    );
    const steps = (
      sql.includes("@ids")
        ? explained.all({ ids: '["1"]' })
        : explained.all(...positional)
    ) as {
      id: number;
      parent: number;
      detail: string;
    }[];
    console.log("  " + sql.replace(/\s+/g, " ").slice(0, 150));
    const depth = new Map<number, number>([[0, 0]]);
    let last = "";
    let repeated = 0;
    for (const s of steps) {
      const at = (depth.get(s.parent) ?? 0) + 1;
      depth.set(s.id, at);
      const text = "    " + "  ".repeat(at - 1) + s.detail;
      if (text === last) repeated += 1;
      else console.log(text);
      last = text;
    }
    if (repeated) console.log(`    (${repeated} repeated steps not shown)`);
  }
}

const wanted = process.argv.slice(2).filter((a) => !a.startsWith("--"));
for (const shape of wanted.length ? (wanted as Shape[]) : shapes) {
  const dir = mkdtempSync(join(tmpdir(), "ledger-timing-"));
  const store = start({ file: join(dir, "t.db"), backups: join(dir, "b") });
  try {
    const { db } = store;
    state = 7;
    console.log(`\n== ${shape}: ${ROWS} transactions`);
    const world = build(db, shape);
    time("type everything, first time", () => retype(db), 1, 5000);
    time("type everything again, nothing to write", () =>
      retype(db, { full: true }),
    );
    const count = (sql: string) => db.prepare(sql).pluck().get();
    console.log(
      `  refunds ${count("SELECT count(*) FROM transactions WHERE refund_of IS NOT NULL")}, pairs ${count("SELECT count(*) FROM transfer_pairs WHERE deleted_at IS NULL")}`,
    );
    const month = day(DAYS - 40).slice(0, 7);
    time("one month's lines", () => ledgerRows(db, month), 7, 50);
    time("one month's category totals", () => categoryTotals(db, month), 7, 50);
    time("one month's totals", () => monthTotals(db, month, day(DAYS)), 7, 50);
    time("unanswered totals, all time", () => unansweredTotals(db));
    const synced: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      world.sync(100);
      const before = performance.now();
      const result = retype(db);
      synced.push(performance.now() - before);
      if (result.full) throw Error("Expected an incremental run");
    }
    synced.sort((a, b) => a - b);
    console.log(
      `  ${"re-type after a 100-row sync".padEnd(40)} median ${synced[2]!.toFixed(1).padStart(7)} ms  max ${synced[4]!.toFixed(1).padStart(7)} ms  ${synced[4]! < 200 ? "< 200 OK" : "OVER 200"}`,
    );
    time("one old row edited", () => {
      db.prepare(
        "UPDATE transactions SET amount_cents=amount_cents-1 WHERE id=(SELECT id FROM transactions WHERE amount_cents<0 ORDER BY date LIMIT 1)",
      ).run();
      return retype(db);
    });
    time(
      "a category excluded or included",
      () => {
        db.prepare("UPDATE categories SET excluded=1-excluded WHERE id=?").run(
          world.categories[2],
        );
        return retype(db);
      },
      3,
    );
    const left = retype(db, { full: true }).written;
    console.log(`  full run after all of that writes ${left} rows`);
    if (left) process.exitCode = 1;
    if (process.argv.includes("--plans")) {
      db.exec("ANALYZE");
      plans(db, "month queries", (d) => {
        ledgerRows(d, month);
        categoryTotals(d, month);
        monthTotals(d, month, day(DAYS));
        unansweredTotals(d);
      });
      world.sync(100);
      plans(db, "re-typing after a sync", (d) => retype(d));
    }
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
