// Edge cases found in review.
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  decimalToCents,
  ledgerLines,
  matchPending,
  monthSummary,
  netWorth,
  pairTransfers,
  typeTransactions,
} from "../src/index.ts";
import type { Facts, Split, Transaction } from "../src/index.ts";

const account = (id: string, balanceCents: number | null = 0) => ({
  id,
  kind: "checking" as const,
  currency: "USD",
  balanceCents,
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
  accounts: [account("a"), account("b")],
  groups: [{ id: "g" }],
  categories: [
    { id: "bills", groupId: "g" },
    { id: "food", groupId: "g" },
  ],
  transactions,
  splits: [],
  baselines: [],
  overrides: [],
  rollovers: [],
  occurrences: [],
  ...extra,
});
const part = (
  id: string,
  transactionId: string,
  amountCents: number,
  extra: Partial<Split> = {},
): Split => ({ id, transactionId, categoryId: "food", amountCents, ...extra });
const march = { asOf: "2026-03-31" };

test("no-budget pace is rounded once, at the end", () => {
  const f = facts([
    tx("jan", "2026-01-01", -100),
    tx("feb", "2026-02-01", -101),
  ]);
  const summary = monthSummary(f, { asOf: "2026-03-17" });
  assert.equal(summary.averagePaceCents, 55); // floor(201 * 17 / 62)
  assert.equal(summary.averageCents, 100);
  const refunds = facts([
    tx("jan", "2026-01-01", 500, { userType: "regular" }),
  ]);
  assert.equal(monthSummary(refunds, march).averagePaceCents, 0);
});

test("an unanswered transfer counts once, at its bank amount", () => {
  const row = tx("z", "2026-03-02", -10000, { plaidPrimary: "TRANSFER_OUT" });
  const splits = [part("s1", "z", -12000), part("s2", "z", 2000)];
  const totals = (f: Facts) => {
    const s = monthSummary(f, march);
    return [s.unansweredOutCents, s.unansweredInCents];
  };
  assert.deepEqual(totals(facts([row], { splits })), [10000, 0]);
  assert.deepEqual(totals(facts([{ ...row, excluded: true }])), [0, 0]);
  const hidden = splits.map((s) => ({ ...s, excluded: true }));
  assert.deepEqual(totals(facts([row], { splits: hidden })), [10000, 0]);
  const categories = [{ id: "food", groupId: "g", excluded: true }];
  assert.deepEqual(
    totals(facts([{ ...row, categoryId: "food" }], { categories })),
    [10000, 0],
  );
});

test("invalid facts are refused with a clear error", () => {
  const good = tx("t", "2026-03-02", -100);
  const baseline = {
    categoryId: "food",
    fromMonth: "2026-01",
    amountCents: 100,
  };
  const occurrence = {
    id: "o",
    recurringId: "r",
    dueDate: "2026-03-01",
    amountCents: -1,
    categoryId: null,
  };
  const group = { id: "g" };
  const category = { id: "food", groupId: "g" };
  const bad: [string, Partial<Facts>, RegExp][] = [
    ["duplicate group", { groups: [group, group] }, /Duplicate group/],
    [
      "duplicate category",
      { categories: [category, category] },
      /Duplicate category/,
    ],
    [
      "duplicate account",
      { accounts: [account("a"), account("a")] },
      /account/,
    ],
    ["month 13", { transactions: [{ ...good, date: "2026-13-30" }] }, /date/],
    [
      "30 February",
      { transactions: [{ ...good, date: "2026-02-30" }] },
      /date/,
    ],
    [
      "orphan split",
      { splits: [part("s", "nope", -1)] },
      /Unknown transaction/,
    ],
    [
      "half cent baseline",
      { baselines: [{ ...baseline, amountCents: 100.5 }] },
      /cents/,
    ],
    [
      "bad month",
      { baselines: [{ ...baseline, fromMonth: "2026-1" }] },
      /month/,
    ],
    ["two baselines", { baselines: [baseline, baseline] }, /Duplicate/],
    [
      "unknown category",
      { transactions: [{ ...good, categoryId: "x" }] },
      /category/,
    ],
    [
      "unknown account",
      { transactions: [{ ...good, accountId: "x" }] },
      /account/,
    ],
    ["unknown group", { categories: [{ id: "food", groupId: "x" }] }, /group/],
    [
      "bad due date",
      { occurrences: [{ ...occurrence, dueDate: "March" }] },
      /date/,
    ],
    [
      "huge amount",
      { transactions: [{ ...good, amountCents: 1e13 }] },
      /cents/,
    ],
    ["bad history", { historyStartDate: "2026-00-01" }, /date/],
  ];
  for (const [name, extra, message] of bad) {
    const f = facts([good], extra);
    assert.throws(() => monthSummary(f, march), message, name);
    assert.throws(() => ledgerLines(f), message, name);
    assert.throws(() => typeTransactions(f), message, name);
    assert.throws(() => pairTransfers(f), message, name);
  }
  assert.throws(() => monthSummary(facts([]), { asOf: "2026-02-30" }), /date/);
  assert.throws(
    () => monthSummary(facts([]), { ...march, month: "2026-13" }),
    /month/,
  );
  // A match to a row that is gone is normal.
  const gone = { ...occurrence, matchedTransactionId: "gone" };
  monthSummary(facts([good], { occurrences: [gone] }), march);
});

test("huge amounts are refused and totals never lose cents", () => {
  const max = Number.MAX_SAFE_INTEGER;
  assert.throws(
    () => netWorth([account("a", max), account("b", 2), account("c", -max)]),
    /cents/,
  );
  assert.throws(() => decimalToCents(10_000_000_000.01), /range/);
  const many = Array.from({ length: 9008 }, (_, i) => account(`a${i}`, 1e12));
  assert.throws(() => netWorth(many), /safe/);
  // (B) * day leaves the safe range; the pace must still be exact.
  const budgets = facts([], {
    categories: Array.from({ length: 400 }, (_, i) => ({
      id: `c${i}`,
      groupId: "g",
    })),
    baselines: Array.from({ length: 400 }, (_, i) => ({
      categoryId: `c${i}`,
      fromMonth: "2026-01",
      amountCents: 1e12 - 1,
    })),
  });
  assert.equal(
    monthSummary(budgets, { asOf: "2026-03-29" }).paceCeilingCents,
    Number((BigInt(400 * (1e12 - 1)) * 29n) / 31n),
  );
});

test("only a user's category survives on the refund of a split purchase", () => {
  const buy = tx("buy", "2026-03-01", -900);
  const splits = [part("s", "buy", -900)];
  const refund = (categorySource: "user" | "rule" | "agent") => {
    const back = tx("back", "2026-03-02", 900, {
      categoryId: "bills",
      categorySource,
    });
    const f = facts([buy, back], { splits });
    const line = ledgerLines(f).find((l) => l.transactionId === "back");
    return [line?.categoryId, line?.needsReview];
  };
  assert.deepEqual(refund("user"), ["bills", false]);
  assert.deepEqual(refund("rule"), [null, true]);
  assert.deepEqual(refund("agent"), [null, true]);
});

test("pending rows: duplicates are refused and blank merchants match nothing", () => {
  const hold = tx("p", "2026-03-01", -100, { pending: true });
  const posted = tx("q", "2026-03-02", -100);
  assert.throws(() => matchPending([hold, hold], [posted]), /Duplicate/);
  assert.throws(() => matchPending([hold], [posted, posted]), /Duplicate/);
  for (const merchant of ["", "  "]) {
    const result = matchPending(
      [{ ...hold, merchant }],
      [{ ...posted, merchant }],
    );
    assert.deepEqual(result, { carry: [], ask: [], unmatched: ["p"] });
  }
  const linked = matchPending(
    [{ ...hold, merchant: "" }],
    [{ ...posted, merchant: "", pendingTransactionId: "p" }],
  );
  assert.equal(linked.carry[0]?.via, "link");
});

test("a detailed Plaid category alone is not blank", () => {
  const out = tx("out", "2026-03-01", -500, { plaidPrimary: "TRANSFER_OUT" });
  const into = (extra: Partial<Transaction>) =>
    tx("in", "2026-03-01", 500, { accountId: "b", ...extra });
  const pairs = (extra: Partial<Transaction>) =>
    pairTransfers(facts([out, into(extra)])).length;
  assert.equal(
    pairs({ plaidDetailed: "FOOD_AND_DRINK_GROCERIES" }),
    0,
    "detailed only",
  );
  assert.equal(pairs({ plaidDetailed: "OTHER" }), 1);
  assert.equal(
    pairs({ plaidPrimary: "OTHER", plaidDetailed: "OTHER_OTHER" }),
    1,
  );
});

test("the bank history start decides which months are complete", () => {
  const f = facts([
    tx("jan", "2026-01-05", -1000),
    tx("feb", "2026-02-05", -3000),
  ]);
  const months = (historyStartDate?: string) =>
    monthSummary(historyStartDate ? { ...f, historyStartDate } : f, march)
      .averageMonths;
  assert.deepEqual(months(), ["2026-02"], "first transaction after the 1st");
  assert.deepEqual(months("2026-01-01"), ["2026-01", "2026-02"]);
  assert.deepEqual(months("2025-12-01"), ["2025-12", "2026-01", "2026-02"]);
  assert.deepEqual(months("2026-02-02"), []);
});

test("nothing before the start date counts, not even its later shares", () => {
  const f = facts(
    [
      tx("old", "2025-12-31", -12000, { categoryId: "food", spreadMonths: 3 }),
      tx("first", "2026-01-01", -700, { categoryId: "food" }),
      tx("rent", "2025-12-30", -5000, { categoryId: "bills" }),
    ],
    {
      startDate: "2026-01-01",
      baselines: [
        { categoryId: "food", fromMonth: "2025-10", amountCents: 1000 },
      ],
      rollovers: [{ categoryId: "food", startMonth: "2025-10" }],
      occurrences: [
        {
          id: "o",
          recurringId: "r",
          dueDate: "2026-01-02",
          amountCents: -5000,
          categoryId: "bills",
          matchedTransactionId: "rent",
        },
      ],
    },
  );
  assert.deepEqual(
    ledgerLines(f).map((l) => l.transactionId),
    ["first"],
  );
  const january = monthSummary(f, { asOf: "2026-01-31" });
  assert.equal(january.netSpendCents, 700);
  assert.equal(january.recurringExpectedCents, 0, "a bill paid before is paid");
  const food = monthSummary(f, { asOf: "2026-02-10" }).categories.find(
    (c) => c.categoryId === "food",
  )!;
  assert.equal(food.netSpendCents, 0);
  assert.equal(food.rolloverInCents, 300, "only January carries over");
  const all = { ...f, startDate: undefined };
  assert.equal(monthSummary(all, { asOf: "2026-01-31" }).netSpendCents, 4700);
});

test("a month cut by the start date is not complete", () => {
  const f = facts([
    tx("old", "2025-11-01", -100),
    tx("jan", "2026-01-20", -1000),
    tx("feb", "2026-02-05", -3000),
  ]);
  const months = (startDate: string) =>
    monthSummary({ ...f, startDate }, march).averageMonths;
  assert.deepEqual(months("2026-01-01"), ["2026-01", "2026-02"]);
  assert.deepEqual(months("2026-01-02"), ["2026-02"]);
});

// --- Behaviour that a change could break without any other test noticing ----

test("refunds prefer a counted purchase, then the same amount, then the latest", () => {
  const match = (purchases: Transaction[]) =>
    typeTransactions(facts([...purchases, tx("back", "2026-03-20", 1000)])).get(
      "back",
    )?.refundOf;
  const older = tx("older", "2026-03-01", -1000);
  const newer = tx("newer", "2026-03-10", -1000);
  assert.equal(match([older, { ...newer, excluded: true }]), "older");
  assert.equal(match([older, { ...newer, amountCents: -2000 }]), "older");
  assert.equal(match([older, newer]), "newer");
});

test("voided rows are ignored", () => {
  const f = facts([tx("v", "2026-03-01", -100, { voided: true })]);
  assert.deepEqual(ledgerLines(f), []);
  assert.equal(monthSummary(f, march).netSpendCents, 0);
});

test("the latest baseline that has started applies", () => {
  const baselines = [
    { categoryId: "food", fromMonth: "2026-01", amountCents: 100 },
    { categoryId: "food", fromMonth: "2026-03", amountCents: 300 },
    { categoryId: "food", fromMonth: "2026-04", amountCents: 900 },
  ];
  assert.equal(monthSummary(facts([], { baselines }), march).budgetCents, 300);
});

test("a split transaction spreads each part", () => {
  const f = facts([tx("t", "2026-01-15", -100, { spreadMonths: 3 })], {
    splits: [part("s1", "t", -60), part("s2", "t", -40)],
  });
  assert.deepEqual(
    ledgerLines(f).map((l) => [l.splitId, l.budgetDate, l.amountCents]),
    [
      ["s1", "2026-01-15", -20],
      ["s2", "2026-01-15", -14],
      ["s1", "2026-02-01", -20],
      ["s2", "2026-02-01", -13],
      ["s1", "2026-03-01", -20],
      ["s2", "2026-03-01", -13],
    ],
  );
});

test("Free to Spend can be negative", () => {
  const f = facts([tx("t", "2026-03-01", -500)], {
    baselines: [{ categoryId: "food", fromMonth: "2026-01", amountCents: 100 }],
  });
  assert.equal(monthSummary(f, march).freeToSpendCents, -400);
});

test("unanswered transfers are totalled over all months", () => {
  const f = facts([
    tx("old", "2025-06-01", -700, { plaidPrimary: "TRANSFER_OUT" }),
  ]);
  assert.equal(monthSummary(f, march).unansweredOutCents, 700);
});

test("a changed split's difference is flagged and has a temporary id", () => {
  const f = facts([tx("t", "2026-03-01", -110)], {
    splits: [part("s1", "t", -100)],
  });
  const added = ledgerLines(f).find((l) => l.amountCents === -10);
  assert.equal(added?.needsReview, true);
  assert.equal(added?.splitId, "unsaved:t:difference");
});

test("spending in a named category without a budget is unbudgeted", () => {
  const f = facts([tx("t", "2026-03-01", -250, { categoryId: "bills" })], {
    baselines: [{ categoryId: "food", fromMonth: "2026-01", amountCents: 100 }],
  });
  assert.equal(monthSummary(f, march).unbudgetedSpendCents, 250);
});

test("spending averages use only the selected preceding months, including empty months", () => {
  const f = facts([
    tx("old", "2025-02-01", -99999),
    tx("year", "2025-03-01", -12000),
    tx("half", "2025-09-01", -6000),
    tx("recent", "2026-02-01", -3000),
    tx("current", "2026-03-01", -90000),
  ]);
  const avg = (averageWindow?: number) =>
    monthSummary({ ...f, averageWindow }, march);
  assert.equal(avg().averageCents, 1500);
  assert.equal(
    monthSummary(f, { asOf: "2026-06-10", month: "2026-03" }).averageCents,
    1500,
  );
  assert.equal(
    monthSummary(f, { asOf: "2026-03-10", month: "2026-06" }).averageCents,
    1500,
  );
  assert.equal(avg(3).averageCents, 1000);
  assert.equal(avg(12).averageCents, 1750);
  assert.equal(avg(12).averageMonths.length, 12);
  assert.throws(() => avg(4), /months/);
});

test("a posted bill joins pace only without a budget, on the posting day", () => {
  const f = facts([tx("rent", "2026-03-05", -5000, { categoryId: "bills" })], {
    occurrences: [
      {
        id: "o",
        recurringId: "r",
        dueDate: "2026-03-05",
        amountCents: -5000,
        categoryId: "bills",
        matchedTransactionId: "rent",
      },
    ],
  });
  assert.equal(monthSummary(f, { asOf: "2026-03-04" }).spentToDateCents, 0);
  assert.equal(monthSummary(f, { asOf: "2026-03-05" }).spentToDateCents, 5000);
  assert.equal(
    monthSummary(
      {
        ...f,
        baselines: [
          { categoryId: "bills", fromMonth: "2026-03", amountCents: 5000 },
        ],
      },
      march,
    ).spentToDateCents,
    0,
  );
});
