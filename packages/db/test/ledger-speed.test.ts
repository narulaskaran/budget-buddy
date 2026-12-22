// The reads behind each screen, on 100,000 transactions over seven years.
import assert from "node:assert/strict";
import { test } from "vitest";
import { budgetSuggestions, readMonthSummary } from "../src/budgets.ts";
import type { Db } from "../src/database.ts";
import { listRecurrings, monthRecurring } from "../src/recurring.ts";
import { listReview } from "../src/review.ts";
import { retype } from "../src/typing.ts";
import {
  listTransactions,
  patchTransaction,
  transactionTotals,
} from "../src/transactions.ts";
import { bigLedger } from "./big-ledger.ts";
import { setup } from "./helpers.ts";

test("every screen's reads stay fast on 100,000 rows", () => {
  const { db } = setup();
  const { categories, ids } = bigLedger(db, 100_000);
  const category = [categories[7]!];
  const month = {
    categories: category,
    from: "2025-10-01",
    to: "2025-10-31",
  };
  const today = "2026-02-20";
  const page = { limit: 50 };
  let next = 1000;
  // Target in ms, as measured with room to spare.
  const reads: [string, number, (db: Db) => unknown][] = [
    [
      "all spending ever",
      130,
      () =>
        db
          .prepare(
            "SELECT -sum(amount_cents) FROM v_ledger_lines WHERE counts_as_spending=1",
          )
          .get(),
    ],
    ["a category's month", 15, () => listTransactions(db, month, page)],
    ["its totals", 20, () => transactionTotals(db, month)],
    [
      "a category's totals",
      20,
      () => transactionTotals(db, { categories: category }),
    ],
    ["a search's totals", 50, () => transactionTotals(db, { search: "maple" })],
    ["To Review", 20, () => listReview(db, page)],
    [
      "the month summary",
      120,
      () => readMonthSummary(db, "2026-01", "2026-01-31"),
    ],
    [
      "budget suggestions",
      120,
      () => budgetSuggestions(db, "2026-01", "2026-01-31"),
    ],
    ["bills", 20, () => listRecurrings(db, { limit: 100 }, today)],
    ["a month's bills", 30, () => monthRecurring(db, "2026-01", today)],
    [
      "marking one reviewed",
      5,
      () => patchTransaction(db, ids[next++]!, { reviewed: true }),
    ],
  ];
  const slow: string[] = [];
  for (const [name, target, read] of reads) {
    read(db);
    // As after any change: nothing remembered from last time.
    db.prepare("UPDATE sync_clock SET seq=seq+1").run();
    const started = performance.now();
    read(db);
    const ms = performance.now() - started;
    console.log(`${name}: ${ms.toFixed(1)} ms of ${target}`);
    // The shared machine may run about five times slower.
    if (ms > target * 5) slow.push(`${name} took ${ms.toFixed(1)} ms`);
  }
  // Half of everything at one shop, a fifth of that handed back.
  db.prepare(
    `UPDATE transactions SET merchant='Mega Store',
 amount_cents=CASE WHEN rowid%5=0 THEN abs(amount_cents)/3+1 ELSE -abs(amount_cents)-1 END
 WHERE rowid%10<5 AND id NOT IN (SELECT transaction_id FROM transaction_splits)`,
  ).run();
  retype(db);
  const refunds = db
    .prepare("SELECT count(refund_of) FROM transactions")
    .pluck()
    .get() as number;
  assert.ok(refunds > 5000);
  const started = performance.now();
  readMonthSummary(db, "2026-01", "2026-01-31");
  const ms = performance.now() - started;
  console.log(`the month summary with ${refunds} refunds: ${ms.toFixed(1)} ms`);
  if (ms > 500 * 2) slow.push(`a refunded month took ${ms.toFixed(1)} ms`);
  assert.deepEqual(slow, []);
}, 120_000);
