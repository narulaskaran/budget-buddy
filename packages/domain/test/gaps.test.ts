// Mutation-check gaps in money logic: each test targets one surviving change.
import assert from "node:assert/strict";
import { test } from "vitest";
import { categoryBudget } from "../src/budget.ts";
import { daysBetween, dayNumber } from "../src/dates.ts";
import { ledgerLines } from "../src/ledger.ts";
import { total } from "../src/money.ts";
import { indexById } from "../src/order.ts";
import { TRANSFER_WINDOW_DAYS } from "../src/pairing.ts";
import { matchPending } from "../src/pending.ts";
import {
  activeTransactions,
  mayPair,
  pairTransfers,
  recurringTransactionIds,
} from "../src/typing.ts";
import { monthSummary } from "../src/index.ts";
import type { Facts, Transaction } from "../src/index.ts";

const account = (id: string, currency = "USD") => ({
  id,
  kind: "checking" as const,
  currency,
  balanceCents: 0,
});
const tx = (
  id: string,
  date: string,
  amountCents: number,
  extra: Partial<Transaction> = {},
): Transaction => ({
  id,
  accountId: "a",
  date,
  amountCents,
  merchant: "Maple Market",
  pending: false,
  categoryId: null,
  ...extra,
});
const facts = (
  transactions: Transaction[],
  extra: Partial<Facts> = {},
): Facts => ({
  accounts: [account("a"), account("b"), account("c")],
  groups: [{ id: "g" }],
  categories: [{ id: "food", groupId: "g" }],
  transactions,
  splits: [],
  baselines: [],
  overrides: [],
  rollovers: [],
  occurrences: [],
  ...extra,
});

const transfer = (
  id: string,
  date: string,
  amountCents: number,
  accountId: string,
  side: "out" | "in",
) =>
  tx(id, date, amountCents, {
    accountId,
    plaidPrimary: side === "out" ? "TRANSFER_OUT" : "TRANSFER_IN",
  });

const isCategorised = (t: Transaction): boolean =>
  t.plaidPrimary === "TRANSFER_IN" ||
  t.plaidPrimary === "TRANSFER_OUT" ||
  t.plaidDetailed === "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT";

/** No remaining out/in pair the greedy pass could legally take. */
const assertPairingComplete = (f: Facts): void => {
  const pairs = pairTransfers(f);
  const paired = new Set(pairs.flatMap((p) => [p.outId, p.inId]));
  const accounts = indexById(f.accounts, "account");
  const recurring = recurringTransactionIds(f.occurrences);
  const open = activeTransactions(f.transactions).filter(
    (t) => mayPair(t, accounts, recurring) && !paired.has(t.id),
  );
  const currency = (id: string) => accounts.get(id)?.currency ?? "";
  for (const out of open.filter((t) => t.amountCents < 0)) {
    for (const inn of open.filter((t) => t.amountCents > 0)) {
      if (out.accountId === inn.accountId) continue;
      if (out.amountCents !== -inn.amountCents) continue;
      if (currency(out.accountId) !== currency(inn.accountId)) continue;
      if (Math.abs(daysBetween(out.date, inn.date)) > TRANSFER_WINDOW_DAYS) {
        continue;
      }
      if (!isCategorised(out) && !isCategorised(inn)) continue;
      assert.fail(`still pairable: ${out.id} and ${inn.id}`);
    }
  }
};

test("every equal transfer on one day pairs, not only the first", () => {
  const day = "2026-03-10";
  const rows = [
    transfer("out-a", day, -40_000, "a", "out"),
    transfer("out-b", day, -40_000, "a", "out"),
    transfer("in-b", day, 40_000, "b", "in"),
    transfer("in-c", day, 40_000, "c", "in"),
  ];
  const f = facts(rows);
  const pairs = pairTransfers(f);
  assert.equal(pairs.length, 2);
  assert.deepEqual(
    new Set(pairs.flatMap((p) => [p.outId, p.inId])),
    new Set(["out-a", "out-b", "in-b", "in-c"]),
  );
  assertPairingComplete(f);
  assert.equal(monthSummary(f, { asOf: day }).unansweredOutCents, 0);
});

test("several inflow accounts at the same amount each take a distinct outflow", () => {
  const day = "2026-03-11";
  const rows = [
    transfer("out-1", day, -25_000, "a", "out"),
    transfer("out-2", day, -25_000, "a", "out"),
    transfer("in-b", day, 25_000, "b", "in"),
    transfer("in-c", day, 25_000, "c", "in"),
  ];
  const f = facts(rows);
  const pairs = pairTransfers(f);
  assert.equal(pairs.length, 2);
  assert.deepEqual(
    new Set(pairs.flatMap((p) => [p.inId])),
    new Set(["in-b", "in-c"]),
  );
  assertPairingComplete(f);
  assert.equal(monthSummary(f, { asOf: day }).unansweredInCents, 0);

  const oneOut = facts([
    transfer("only-out", day, -25_000, "a", "out"),
    transfer("in-b", day, 25_000, "b", "in"),
    transfer("in-c", day, 25_000, "c", "in"),
  ]);
  assert.equal(pairTransfers(oneOut).length, 1);
  assert.equal(monthSummary(oneOut, { asOf: day }).unansweredInCents, 25_000);
});

test("each ledger line carries the unanswered flag for unpaired transfers only", () => {
  const pairedOut = transfer("move-out", "2026-03-05", -300, "a", "out");
  const pairedIn = transfer("move-in", "2026-03-05", 300, "b", "in");
  const lone = transfer("zelle", "2026-03-06", -900, "a", "out");
  const purchase = tx("buy", "2026-03-07", -120);
  const f = facts([pairedOut, pairedIn, lone, purchase]);
  const flags = Object.fromEntries(
    ledgerLines(f).map((line) => [line.transactionId, line.unanswered]),
  );
  assert.deepEqual(flags, {
    "move-out": false,
    "move-in": false,
    zelle: true,
    buy: false,
  });
});

test("rollover treats a month with no budget as zero, not as missing", () => {
  const f = facts(
    [
      tx("jan", "2026-01-08", -100, { categoryId: "food" }),
      tx("feb", "2026-02-08", -50, { categoryId: "food" }),
      tx("mar", "2026-03-08", -80, { categoryId: "food" }),
    ],
    {
      baselines: [
        { categoryId: "food", fromMonth: "2026-03", amountCents: 10_000 },
      ],
      rollovers: [{ categoryId: "food", startMonth: "2026-01" }],
    },
  );
  const april = categoryBudget(f, ledgerLines(f), "food", "2026-04");
  assert.equal(april.rolloverInCents, 9_770);
  assert.equal(april.effectiveCents, 19_770);
});

test("a category's bills are told apart from what else was spent in it", () => {
  const f = facts([
    tx("bill", "2026-03-02", -4400, { categoryId: "food" }),
    tx("snack", "2026-03-08", -600, { categoryId: "food" }),
    tx("before", "2026-02-02", -4400, { categoryId: "food" }),
  ]);
  const lines = ledgerLines(f).map((line) => ({
    ...line,
    recurring: line.transactionId !== "snack",
  }));
  const march = categoryBudget(f, lines, "food", "2026-03");
  assert.equal(march.netSpendCents, 5000);
  assert.equal(march.recurringSpentCents, 4400);
});

test("totals fall back to bigint when the running sum leaves safe integers", () => {
  const edge = Number.MAX_SAFE_INTEGER;
  assert.equal(total([edge, 1, -1]), edge);
  assert.equal(total([edge, 1, 1, -2]), edge);
});

test("zero amounts on pending and posted rows still link when named", () => {
  const hold = tx("hold", "2026-03-01", 0, { pending: true });
  const posted = tx("posted", "2026-03-02", 0, {
    pendingTransactionId: "hold",
  });
  const linked = matchPending([hold], [posted]);
  assert.deepEqual(linked.carry, [
    { pendingId: "hold", postedId: "posted", via: "link" },
  ]);
  assert.equal(
    pairTransfers(
      facts([
        transfer("out", "2026-03-03", 0, "a", "out"),
        transfer("in", "2026-03-03", 0, "b", "in"),
      ]),
    ).length,
    0,
  );
  assert.equal(
    monthSummary(facts([tx("free", "2026-03-04", 0)]), { asOf: "2026-03-31" })
      .netSpendCents,
    0,
  );
});

test("transfer pairing counts days across century and leap boundaries", () => {
  assert.equal(
    daysBetween("1999-12-30", "2000-01-03"),
    dayNumber("2000-01-03") - dayNumber("1999-12-30"),
  );
  const out = transfer("y2k-out", "1999-12-30", -77_700, "a", "out");
  const inn = transfer("y2k-in", "2000-01-03", 77_700, "b", "in");
  assert.deepEqual(pairTransfers(facts([out, inn])), [
    { outId: "y2k-out", inId: "y2k-in" },
  ]);
  assertPairingComplete(facts([out, inn]));
  assert.equal(daysBetween("2100-02-28", "2100-03-01"), 1);
});
