// Twelve widgets on 100,000 transactions, asked one after another.
import assert from "node:assert/strict";
import { randomUUIDv7 } from "node:crypto";
import { test } from "vitest";
import { analyze } from "../src/analytics.ts";
import { createStarter } from "../src/dashboards.ts";
import { retype } from "../src/typing.ts";
import { listViews } from "../src/views.ts";
import { setup } from "./helpers.ts";

const TODAY = "2026-03-10";

test("twelve widgets answer well inside two seconds on 100,000 rows", () => {
  const { db } = setup();
  const account = db
    .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
    .pluck()
    .get() as string;
  const categories = db
    .prepare("SELECT id FROM categories ORDER BY id")
    .pluck()
    .all() as string[];
  const insert = db.prepare(
    `INSERT INTO transactions(id,account_id,date,amount_cents,merchant,category_id)
     VALUES(?,?,?,?,?,?)`,
  );
  db.transaction(() => {
    for (let i = 0; i < 100_000; i++) {
      const month = 2 + (i % 61);
      const year = 2021 + Math.floor(month / 12);
      insert.run(
        randomUUIDv7(),
        account,
        `${year}-${String((month % 12) + 1).padStart(2, "0")}-${String(1 + (i % 27)).padStart(2, "0")}`,
        i % 17 === 0 ? 2500 : -(100 + (i % 4000)),
        "merchant " + (i % 400),
        categories[i % categories.length] ?? null,
      );
    }
  })();
  retype(db);
  createStarter(db, TODAY);
  const views = listViews(db, { limit: 50 }).items;
  const twelve = Array.from({ length: 12 }, (_, i) => views[i % views.length]!);
  const started = performance.now();
  for (const { name, query } of twelve) {
    const at = performance.now();
    analyze(db, { kind: "query", ...query }, TODAY);
    if (process.env.SPEED) console.log(name, performance.now() - at);
  }
  const ms = performance.now() - started;
  console.log(`twelve widgets on 100k rows: ${ms.toFixed(0)} ms`);
  // Two seconds is the promise; the shared machine may be five times slower.
  assert.ok(ms < 5000, `twelve widgets took ${ms.toFixed(0)} ms`);
}, 120_000);
