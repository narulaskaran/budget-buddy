// The view and the SQL totals against the domain.
import assert from "node:assert/strict";
import { test } from "vitest";
import { monthSummary } from "@budget-buddy/domain";
import type { Facts, Split, Transaction } from "@budget-buddy/domain";
import {
  ruleScenarios,
  specScenarios,
  typeScenarios,
} from "@budget-buddy/domain/fixtures";
import { facts as randomFacts } from "../../domain/test/generate.ts";
import { forAllSeeds } from "../../domain/test/random.ts";
import type { Db } from "../src/database.ts";
import {
  categoryTotals,
  ledgerRows,
  monthTotals,
  unansweredTotals,
} from "../src/ledger.ts";
import { retype } from "../src/typing.ts";
import { setup, withDb } from "./helpers.ts";
import { factsFromDb, load, matchesDomain } from "./ledger-helpers.ts";

/** SQL totals equal monthSummary for one month. */
function sameTotals(db: Db, asOf: string, month = asOf.slice(0, 7)) {
  const facts = factsFromDb(db);
  const want = monthSummary(facts, { asOf, month });
  const totals = monthTotals(db, month, asOf);
  assert.deepEqual(totals, {
    netSpendCents: want.netSpendCents,
    nonRecurringSpendCents: want.nonRecurringSpendCents,
    recurringPaidCents: want.recurringPaidCents,
    spentToDateCents: want.spentToDateCents,
    earlierSpendCents: want.earlierSpendCents,
  });
  const byCategory = categoryTotals(db, month);
  for (const c of want.categories)
    assert.equal(byCategory.get(c.categoryId) ?? 0, c.netSpendCents);
  assert.equal(
    [...byCategory.values()].reduce((a, b) => a + b, 0),
    want.netSpendCents,
  );
  assert.deepEqual(unansweredTotals(db), {
    outCents: want.unansweredOutCents,
    inCents: want.unansweredInCents,
  });
  const foreign = new Set(
    ledgerRows(db)
      .filter((l) => l.foreign)
      .map((l) => l.accountId),
  );
  assert.deepEqual([...foreign].sort(), want.foreignAccountIds);
}

const scenarios = [...specScenarios, ...typeScenarios, ...ruleScenarios];

test.each(scenarios.map((s) => [s.name, s] as const))(
  "fixture %s gives the same lines, types and totals from the database",
  (_name, scenario) => {
    for (const step of scenario.steps) {
      withDb((db) => {
        const id = load(db, step.facts);
        retype(db);
        matchesDomain(db);
        const month = step.expected.monthOf ?? step.asOf.slice(0, 7);
        sameTotals(db, step.asOf, month);
        // The hand-worked figures themselves, not only agreement with code.
        const figures = {
          ...monthTotals(db, month, step.asOf),
          unansweredOutCents: unansweredTotals(db).outCents,
          unansweredInCents: unansweredTotals(db).inCents,
        } as Record<string, unknown>;
        for (const [key, value] of Object.entries(step.expected.month ?? {}))
          if (key in figures)
            assert.equal(figures[key], value, `${step.label}: ${key}`);
        const types = db.prepare(
          "SELECT type,needs_review,refund_of FROM transactions WHERE id=?",
        );
        for (const [alias, want] of Object.entries(step.expected.types ?? {})) {
          const got = types.get(id(alias)) as Record<string, unknown>;
          assert.equal(got.type, want.type, alias);
          if (want.needsReview !== undefined)
            assert.equal(got.needs_review, Number(want.needsReview), alias);
          if (want.refundOf !== undefined)
            assert.equal(got.refund_of, id(want.refundOf), alias);
        }
      });
    }
  },
);

test("random ledgers give the domain's lines and month totals", () => {
  forAllSeeds((r) => {
    withDb((db) => {
      const f = randomFacts(r);
      // Each recurring match must be to a real row for the foreign key.
      load(db, f);
      retype(db);
      matchesDomain(db);
      for (const month of ["2026-01", "2026-02", "2026-03", "2026-04"])
        sameTotals(db, "2026-03-10", month);
    });
  }, 60);
  // Slow only on a busy machine.
}, 30_000);

const account = { id: "a", kind: "checking", currency: "USD" } as const;
const base: Facts = {
  accounts: [{ ...account, balanceCents: 0 }],
  groups: [{ id: "g" }, { id: "off", excluded: true }],
  categories: [
    { id: "c", groupId: "g" },
    { id: "hidden", groupId: "g", excluded: true },
    { id: "grouped", groupId: "off" },
  ],
  transactions: [],
  splits: [],
  baselines: [],
  overrides: [],
  rollovers: [],
  occurrences: [],
};
const row = (
  id: string,
  amountCents: number,
  extra: Partial<Transaction> = {},
): Transaction => ({
  id,
  accountId: "a",
  date: "2026-03-05",
  amountCents,
  merchant: "Maple Market",
  pending: false,
  categoryId: "c",
  ...extra,
});
const part = (
  id: string,
  transactionId: string,
  amountCents: number,
  extra: Partial<Split> = {},
): Split => ({ id, transactionId, categoryId: "c", amountCents, ...extra });

function against(f: Partial<Facts>, check?: (db: Db) => void) {
  const { db } = setup();
  load(db, { ...base, ...f });
  retype(db);
  matchesDomain(db);
  // Never a split parent beside its parts: each transaction's lines add up once.
  const sums = db
    .prepare(
      `SELECT transaction_id, sum(amount_cents) lines, max(bank_amount_cents) bank,
 count(split_id) parts, count(*) all_lines FROM v_ledger_lines GROUP BY transaction_id`,
    )
    .all() as Record<string, number>[];
  for (const s of sums) {
    assert.equal(s.lines, s.bank);
    assert.ok(s.parts === 0 || s.parts === s.all_lines);
  }
  check?.(db);
}

test("spreading matches the domain over month ends, leap years and both signs", () => {
  const dates = [
    "2024-01-31",
    "2024-02-29",
    "2025-02-28",
    "2025-11-30",
    "2025-12-31",
    "0001-01-01",
    "9999-01-01",
  ];
  const amounts = [-1000001, -10001, -100, -11, -7, -1, 0, 1, 5, 13, 10001];
  const transactions: Transaction[] = [];
  const splits: Split[] = [];
  let n = 0;
  for (const date of dates)
    for (const cents of amounts)
      for (const spreadMonths of [1, 3, 6, 12] as const) {
        const id = `t${n++}`;
        transactions.push(row(id, cents, { date, spreadMonths }));
        if (n % 2)
          splits.push(
            part(`${id}-a`, id, 1 - 2 * (n % 3)),
            part(`${id}-b`, id, cents - (1 - 2 * (n % 3))),
          );
      }
  against({ transactions, splits }, (db) => {
    const march = db
      .prepare(
        `SELECT budget_date d, amount_cents c FROM v_ledger_lines
 WHERE bank_amount_cents=-100 AND cash_date='2025-12-31' AND split_id IS NULL ORDER BY d`,
      )
      .all() as { d: string; c: number }[];
    assert.ok(march.some((l) => l.d === "2026-01-01" && l.c === -33));
  });
});

test("parts that no longer sum to the parent are reconciled as the domain does", () => {
  const flagged = { categoryId: null, flagged: true };
  against({
    transactions: [
      row("new", -1000, { spreadMonths: 3 }),
      row("again", -1000),
      row("gone", -700),
      row("kept", -700),
      row("vanish", 0),
      row("zero", 0),
      row("two", -900),
      row("exact", -500),
    ],
    splits: [
      // No adjustment yet: a flagged, uncategorized one is added.
      part("new-a", "new", -300),
      // An earlier adjustment takes the change, keeping its excluded mark.
      part("again-a", "again", -300),
      part("again-b", "again", -200, { ...flagged, excluded: true }),
      // It is no longer needed and drops out.
      part("gone-a", "gone", -700),
      part("gone-b", "gone", -50, flagged),
      // A flagged part with a category is not the adjustment.
      part("kept-a", "kept", -600, { flagged: true }),
      // Alone and no longer needed: the parent is unsplit again.
      part("vanish-a", "vanish", -50, flagged),
      // A part of zero that already balances stays.
      part("zero-a", "zero", 0, flagged),
      // Of two adjustments only the first by id changes.
      part("two-a", "two", -100, flagged),
      part("two-b", "two", -100, flagged),
      part("exact-a", "exact", -500, flagged),
    ],
  });
});

test("splits, exclusion, currency and state are marked, and kept or dropped", () => {
  against(
    {
      accounts: [
        ...base.accounts,
        { id: "b", kind: "cash", currency: "CAD", balanceCents: 0 },
      ],
      transactions: [
        row("by-row", -100, { excluded: true }),
        row("by-category", -100, { categoryId: "hidden" }),
        row("by-group", -100, { categoryId: "grouped" }),
        row("by-part", -100),
        row("none", -100, { categoryId: null }),
        row("abroad", -100, { accountId: "b" }),
        row("pending", -100, { pending: true }),
        row("replaced", -100, { pending: true }),
        row("posted", -120, { pendingTransactionId: "replaced" }),
        row("back", -100, { pending: true }),
        row("undone", -120, { pendingTransactionId: "back", deleted: true }),
        row("still", -100, { pending: true }),
        row("by-pending", -120, {
          pendingTransactionId: "still",
          pending: true,
        }),
        row("held", -100, { pending: true }),
        row("voider", -120, { pendingTransactionId: "held", voided: true }),
        row("deleted", -100, { deleted: true }),
        row("voided", -100, { voided: true }),
        row("income", 5000, { plaidPrimary: "INCOME" }),
        row("moved", -2500, { plaidPrimary: "TRANSFER_OUT" }),
      ],
      splits: [
        part("by-part-a", "by-part", -40, { excluded: true }),
        part("by-part-b", "by-part", -60, { categoryId: "hidden" }),
      ],
    },
    (db) => {
      sameTotals(db, "2026-03-31");
      const counted = db
        .prepare(
          "SELECT count(*) FROM v_ledger_lines WHERE counts_as_spending=1",
        )
        .pluck()
        .get();
      // none, pending, posted, back, still, by-pending, held
      assert.equal(counted, 7);
      assert.equal(ledgerRows(db).length, 15);
      const flags = db
        .prepare(
          "SELECT sum(excluded) e, sum(is_foreign) f FROM v_ledger_lines",
        )
        .get();
      assert.deepEqual(flags, { e: 5, f: 1 });
    },
  );
});

test("recurring marks a live, unskipped match only", () => {
  const bill = (id: string, matched: string, skipped = false) => ({
    id,
    recurringId: "r-" + id,
    dueDate: "2026-03-01",
    amountCents: -100,
    categoryId: null,
    matchedTransactionId: matched,
    skipped,
  });
  against(
    {
      transactions: [row("paid", -100), row("skip", -100), row("gone", -100)],
      occurrences: [
        bill("x", "paid"),
        bill("y", "skip", true),
        bill("z", "gone"),
      ],
    },
    (db) => {
      db.exec(
        "UPDATE recurring_occurrences SET deleted_at='2026-03-02' WHERE id=(SELECT id FROM recurring_occurrences WHERE status<>'skipped' AND deleted_at IS NULL ORDER BY id LIMIT 1)",
      );
      retype(db);
      matchesDomain(db);
      assert.equal(
        ledgerRows(db).filter((l) => l.recurring).length,
        1,
        "only the paid one",
      );
    },
  );
});

test("a total a number cannot hold to the cent is refused, not rounded", () => {
  const transactions = Array.from({ length: 9100 }, (_, i) =>
    row(`t${i}`, -1e12 + 1),
  );
  const { db } = setup();
  load(db, { ...base, transactions });
  retype(db);
  assert.throws(() => monthTotals(db, "2026-03", "2026-03-31"), /safe integer/);
  assert.throws(() => categoryTotals(db, "2026-03"), /safe integer/);
});

test("month queries reach transactions by index", () => {
  const { db } = setup();
  const plans: string[] = [];
  const spy = {
    prepare(sql: string) {
      const bound = sql.replaceAll("?", "'2026-03-01'");
      const plan = db.prepare("EXPLAIN QUERY PLAN " + bound).all() as {
        detail: string;
      }[];
      plans.push(...plan.map((p) => p.detail));
      return db.prepare(sql);
    },
  } as unknown as Db;
  ledgerRows(spy, "2026-03");
  categoryTotals(spy, "2026-03");
  monthTotals(spy, "2026-03", "2026-03-10");
  assert.ok(plans.some((p) => /SEARCH t USING INDEX .*date/.test(p)));
  assert.ok(plans.some((p) => /USING INDEX spread_rows/.test(p)));
  // A scan is only allowed through the partial indexes that hold the few
  // spread and split rows.
  const scans = plans.filter(
    (p) => /^SCAN (t|s|o|p|x|a)\b/.test(p) && !/spread_rows|split_rows/.test(p),
  );
  assert.deepEqual(scans, []);
});

test("a malformed month or date is refused, not read as an empty one", () => {
  const { db } = setup();
  for (const month of ["2026-3", "2026-13", "march", ""]) {
    assert.throws(() => ledgerRows(db, month), /Not a month/);
    assert.throws(() => monthTotals(db, month, "2026-03-10"), /Not a month/);
  }
  assert.throws(() => monthTotals(db, "2026-03", "2026-03"), /Not a date/);
});
