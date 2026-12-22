// Timings and query plans for the analytics engine on 100,000 rows. From the
// repository root with Node 24:
//   node packages/db/benchmark-analytics.ts [--plans]
import { randomUUIDv7 } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { makeTempDir } from "../../tools/temp-run.ts";
import { analyze } from "./src/analytics.ts";
import { write, type Db } from "./src/database.ts";
import { detectAll } from "./src/recurring.ts";
import { start } from "./src/storage.ts";
import { retype } from "./src/typing.ts";

const ROWS = 100_000;
const DAYS = 720;
const TODAY = "2026-12-22";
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
  const groups = [0, 1, 2, 3].map((i) =>
    one("INSERT INTO category_groups(name) VALUES(?)", "group " + i),
  );
  const categories = Array.from({ length: 40 }, (_, i) => {
    const id = one(
      "INSERT INTO categories(name,group_id) VALUES(?,?)",
      "category " + i,
      groups[i % 4],
    );
    one(
      "INSERT INTO budget_baselines(category_id,from_month,amount_cents) VALUES(?,?,?)",
      id,
      "2025-01",
      100_000,
    );
    return id;
  });
  const tags = ["a", "b", "c"].map((name) =>
    one("INSERT INTO tags(name) VALUES(?)", name),
  );
  const insert = db.prepare(
    `INSERT INTO transactions(id,account_id,date,amount_cents,merchant,description,category_id,spread_months,plaid_primary)
 VALUES(?,?,?,?,?,?,?,?,?)`,
  );
  const tag = db.prepare(
    "INSERT INTO transaction_tags(transaction_id,tag_id) VALUES(?,?)",
  );
  const add = (
    date: string,
    cents: number,
    merchant: string,
    spread = 1,
    plaid: string | null = null,
  ) => {
    const id = randomUUIDv7();
    insert.run(
      id,
      accounts[random(3)],
      date,
      cents,
      merchant,
      merchant,
      random(11) ? categories[random(40)] : null,
      spread,
      plaid,
    );
    return id;
  };
  write(db, () => {
    for (let i = 0; i < ROWS - 20 * 24; i++) {
      const id = add(
        day(random(DAYS)),
        i % 17 === 0 ? 2500 : -(100 + random(20000)),
        i % 50 === 0 ? "Busy Market" : "merchant " + random(400),
        i % 200 === 0 ? 3 : 1,
        i % 31 === 0 ? "INCOME" : null,
      );
      if (i % 7 === 0) tag.run(id, tags[random(3)]);
    }
    for (let b = 0; b < 20; b++)
      for (let m = 0; m < 24; m++)
        add(
          `${2025 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-05`,
          -(1000 + b * 100),
          "bill " + b,
        );
  });
  retype(db, { full: true });
  detectAll(db, TODAY);
}

const dir = makeTempDir("buddy-analytics-bench-");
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

    const time = (label: string, request: object, budgetMs = 150) => {
      analyze(db, request, TODAY);
      const times = [0, 1, 2, 3, 4].map(() => {
        const started = performance.now();
        analyze(db, request, TODAY);
        return performance.now() - started;
      });
      const ms = times.sort((a, b) => a - b)[2]!;
      console.log(`${label}: ${ms.toFixed(0)} ms (target ${budgetMs} ms)`);
    };
    const all = { from: "2025-01-01", to: "2026-12-31" };
    const query = (more: object) => ({
      kind: "query",
      measure: "spending",
      range: all,
      ...more,
    });
    time("total", query({}));
    time("count", query({ measure: "count" }));
    time("category x month", query({ groupBy: ["category", "month"] }));
    time("merchant, top 10", query({ groupBy: ["merchant"], limit: 10 }));
    time("tag x month", query({ groupBy: ["tag", "month"] }));
    time("week", query({ groupBy: ["week"] }));
    time(
      "count by category",
      query({ measure: "count", groupBy: ["category"] }),
    );
    time("search", query({ filters: { search: "Busy Market" } }));
    time(
      "year against last year, by month",
      query({
        range: { last: 1, unit: "year" },
        compare: "last-year",
        groupBy: ["month"],
      }),
    );
    time(
      "3 months by category",
      query({ range: { last: 3, unit: "month" }, groupBy: ["category"] }),
    );
    time("cash flow, two years", { kind: "cash-flow", range: all });
    time("cash flow, this month", {
      kind: "cash-flow",
      range: { last: 1, unit: "month" },
    });
    time("Overview", { kind: "overview" }, 200);
    time("unusual", { kind: "unusual" });

    if (showPlans) {
      // Plans come from the statements the engine really runs.
      const prepare = db.prepare.bind(db);
      const seen = new Set<string>();
      db.prepare = ((sql: string) => {
        if (sql.includes("v_ledger_lines")) seen.add(sql);
        return prepare(sql);
      }) as typeof db.prepare;
      analyze(db, query({ groupBy: ["category", "month"] }), TODAY);
      analyze(db, { kind: "unusual" }, TODAY);
      db.prepare = prepare;
      for (const sql of seen) {
        const params = Array<string>(sql.split("?").length - 1).fill("2026");
        console.log("\n" + sql);
        for (const row of db
          .prepare("EXPLAIN QUERY PLAN " + sql)
          .all(...params) as { detail: string }[])
          console.log("  " + row.detail);
      }
    }
  } finally {
    store.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
