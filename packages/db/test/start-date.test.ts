// The start date hides older transactions everywhere, deletes nothing, and
// agrees with the domain.
import assert from "node:assert/strict";
import { test } from "vitest";
import { monthSummary } from "@budget-buddy/domain";
import { facts as randomFacts } from "../../domain/test/generate.ts";
import { forAllSeeds } from "../../domain/test/random.ts";
import { undo } from "../src/audit.ts";
import {
  readMonthSummary,
  readStartDate,
  setStartDate,
} from "../src/budgets.ts";
import type { Db } from "../src/database.ts";
import { everythingJson, transactionsCsv } from "../src/exports.ts";
import { loadFacts } from "../src/facts.ts";
import { ledgerRows } from "../src/ledger.ts";
import { listReview, reviewCount } from "../src/review.ts";
import { search } from "../src/search.ts";
import {
  getTransaction,
  listTransactions,
  transactionTotals,
} from "../src/transactions.ts";
import { retype } from "../src/typing.ts";
import { setup, withDb } from "./helpers.ts";
import { matchesDomain } from "./ledger-helpers.ts";
import { loadFull } from "./load-facts.ts";

const today = "2026-03-10";

function household() {
  const { db } = setup();
  const account = db
    .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
    .pluck()
    .get() as string;
  const add = (date: string, cents: number) =>
    db
      .prepare(
        `INSERT INTO transactions(account_id,date,amount_cents,merchant,plaid_primary)
 VALUES(?,?,?,'Maple Market','TRANSFER_OUT') RETURNING id`,
      )
      .pluck()
      .get(account, date, cents) as string;
  const old = add("2025-12-31", -500);
  const first = add("2026-01-01", -700);
  retype(db);
  return { db, old, first };
}

const text = (parts: Iterable<string>) => [...parts].join("");
const ids = (page: { items: { id: string }[] }) => page.items.map((t) => t.id);
const shown = (db: Db) => ({
  list: ids(listTransactions(db, {}, { limit: 50 })),
  searched: ids(listTransactions(db, { search: "maple" }, { limit: 50 })),
  found: search(db, "maple").ids,
  review: ids(listReview(db, { limit: 50 })),
  lines: ledgerRows(db)
    .map((l) => l.transactionId)
    .toReversed(),
  waiting: reviewCount(db),
  count: transactionTotals(db, {}).count,
});

test("older transactions leave every list, and come back", () => {
  const { db, old, first } = household();
  const before = shown(db);
  assert.equal(before.count, 2);
  assert.deepEqual(before.list, [first, old]);
  const { batch, ...start } = setStartDate(db, "2026-01-01", today);
  assert.deepEqual(start, {
    date: "2026-01-01",
    firstDate: "2025-12-31",
    hidden: 1,
  });
  assert.deepEqual(shown(db), {
    list: [first],
    searched: [first],
    found: [first],
    review: [first],
    lines: [first],
    waiting: 1,
    count: 1,
  });
  assert.ok(!text(transactionsCsv(db, {})).includes(old));
  assert.ok(text(everythingJson(db, today)).includes(old), "kept in JSON");
  assert.equal(getTransaction(db, old).id, old, "a link still opens it");
  undo(db, { actor: "user" }, batch!);
  assert.deepEqual(shown(db), before);
  setStartDate(db, "2026-01-01", today);
  setStartDate(db, null, today);
  assert.deepEqual(shown(db), before);
  assert.equal(readStartDate(db).hidden, 0);
});

test("a date that is not real or not yet here is refused", () => {
  const { db } = household();
  for (const date of ["2026-02-30", "2026-1-1", "", "2026-03-11"])
    assert.throws(() => setStartDate(db, date, today), /real date|earlier/);
  assert.equal(readStartDate(db).date, null);
});

test("the view and the summary agree with the domain", () => {
  let hid = 0;
  forAllSeeds((r) => {
    withDb((db) => {
      loadFull(db, randomFacts(r));
      const date = `2026-0${r.int(1, 3)}-0${r.int(1, 9)}`;
      db.prepare("UPDATE settings SET start_date=?").run(date);
      retype(db);
      hid += readStartDate(db).hidden;
      matchesDomain(db);
      const facts = loadFacts(db);
      assert.equal(facts.startDate, date);
      for (const month of ["2026-01", "2026-02", "2026-03"])
        assert.deepEqual(
          readMonthSummary(db, month, today),
          monthSummary(facts, { asOf: today, month }),
        );
    });
  }, 30);
  assert.ok(hid > 0, "some rows were hidden");
}, 20_000);
