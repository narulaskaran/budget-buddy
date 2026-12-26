// Edge cases that are clearer as direct checks than as fixtures.
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  addMonths,
  daysBetween,
  daysInMonth,
  decimalToCents,
  matchPending,
  monthOf,
  monthSummary,
  pairTransfers,
  splitError,
  spreadAmount,
  typeTransactions,
} from "../src/index.ts";
import { paced, payoffMonths } from "../src/budget.ts";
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

test("calendar arithmetic over month ends, leap years and year boundaries", () => {
  assert.deepEqual(
    ["2024-02", "2025-02", "1900-02", "2000-02"].map(daysInMonth),
    [29, 28, 28, 29],
  );
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2026-01", -1), "2025-12");
  assert.equal(addMonths("2026-03", -27), "2023-12");
  const day = 86_400_000;
  for (let i = 0; i < 1500; i += 1) {
    const date = new Date(Date.UTC(2023, 0, 1) + i * day)
      .toISOString()
      .slice(0, 10);
    assert.equal(daysBetween("2023-01-01", date), i, date);
  }
  assert.equal(daysBetween("2100-02-28", "2100-03-01"), 1);
  for (const bad of ["2026-02-29", "2026-13-01", "2026-1-1", "2026-04-31"])
    assert.throws(() => monthOf(bad), bad);
});

test("conversion and split input is checked", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 1e21])
    assert.throws(() => decimalToCents(bad));
  assert.equal(Object.is(decimalToCents(-0.001), 0), true);
  assert.throws(() => spreadAmount(100, 2));
  const parent = { id: "p", amountCents: -100 };
  const part = {
    id: "s",
    transactionId: "p",
    categoryId: null,
    amountCents: -99,
  };
  assert.match(splitError(parent, [part]) ?? "", /sum to -99/);
  assert.match(splitError(parent, []) ?? "", /at least one/);
});

test("pairing prefers two categorised sides, then the closest date, then the earliest", () => {
  const out = tx("out", "2026-03-05", -500, { plaidPrimary: "TRANSFER_OUT" });
  const plain = tx("plain", "2026-03-05", 500, { accountId: "b" });
  const marked = tx("marked", "2026-03-08", 500, {
    accountId: "c",
    plaidPrimary: "TRANSFER_IN",
  });
  assert.deepEqual(pairTransfers(facts([out, plain, marked])), [
    { outId: "out", inId: "marked" },
  ]);
  const near = { ...marked, id: "near", date: "2026-03-06" };
  assert.deepEqual(pairTransfers(facts([out, marked, near])), [
    { outId: "out", inId: "near" },
  ]);
  const twin = { ...out, id: "earlier", date: "2026-03-03" };
  const into = { ...marked, date: "2026-03-04" };
  assert.deepEqual(pairTransfers(facts([out, twin, into])), [
    { outId: "earlier", inId: "marked" },
  ]);
  // Date order, not id order: the earlier outflow takes the only inflow.
  const early = { ...out, id: "z-early", date: "2026-03-04" };
  const late = { ...out, id: "a-late", date: "2026-03-06" };
  const only = { ...marked, id: "only", date: "2026-03-05" };
  assert.deepEqual(pairTransfers(facts([late, early, only])), [
    { outId: "z-early", inId: "only" },
  ]);
});

test("no pair without a Plaid transfer side, across currencies or within one account", () => {
  const out = tx("out", "2026-03-05", -500, { plaidPrimary: "TRANSFER_OUT" });
  const into = tx("in", "2026-03-05", 500, { accountId: "b" });
  const { plaidPrimary: _, ...bare } = out;
  assert.deepEqual(pairTransfers(facts([bare, into])), []);
  assert.deepEqual(
    pairTransfers(facts([out, { ...into, accountId: "a" }])),
    [],
  );
  assert.deepEqual(
    pairTransfers(
      facts([out, into], { accounts: [account("a"), account("b", "CAD")] }),
    ),
    [],
  );
});

test("typing order: user, rule, card payment, recurring, pair, refund, income, transfer", () => {
  const card = { plaidDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" };
  const rows = [
    tx("buy", "2026-03-01", -900),
    tx("user", "2026-03-02", -1, {
      userType: "income",
      ruleType: "transfer",
      ...card,
    }),
    tx("rule", "2026-03-02", -2, { ruleType: "income", ...card }),
    tx("bill", "2026-03-02", -3),
    tx("card", "2026-03-02", 4, card),
    tx("refund", "2026-03-02", 5),
    tx("pay", "2026-03-02", 6, {
      plaidPrimary: "INCOME",
      merchant: "Northwind Payroll",
    }),
    tx("loan", "2026-03-02", -7, {
      plaidPrimary: "LOAN_PAYMENTS",
      plaidDetailed: "LOAN_PAYMENTS_MORTGAGE_PAYMENT",
    }),
  ];
  const occurrences = [
    {
      id: "o",
      recurringId: "r",
      dueDate: "2026-03-02",
      amountCents: -3,
      categoryId: null,
      matchedTransactionId: "bill",
    },
  ];
  const typings = typeTransactions(facts(rows, { occurrences }));
  assert.deepEqual(
    Object.fromEntries(
      [...typings].map(([id, t]) => [id, `${t.type}/${t.reason}`]),
    ),
    {
      bill: "regular/recurring",
      buy: "regular/default",
      card: "transfer/card-payment",
      loan: "regular/default",
      pay: "income/income",
      refund: "regular/refund",
      rule: "income/rule",
      user: "income/user",
    },
  );
});

test("refunds: excluded purchases stay excluded, oversized and split ones are handled with care", () => {
  const buy = tx("buy", "2026-03-01", -900, {
    categoryId: "food",
    excluded: true,
  });
  const back = tx("back", "2026-03-02", 900);
  assert.equal(
    monthSummary(facts([buy, back]), { asOf: "2026-03-31" }).netSpendCents,
    0,
  );

  const big = tx("big", "2026-03-03", 5000);
  assert.equal(
    typeTransactions(facts([{ ...buy, excluded: false }, big])).get("big")
      ?.needsReview,
    true,
  );

  const splits = [
    { id: "s", transactionId: "buy", categoryId: "food", amountCents: -900 },
  ];
  assert.equal(
    typeTransactions(facts([buy, back], { splits })).get("back")
      ?.inheritedCategoryId,
    null,
  );

  const dropped = [{ ...splits[0]!, excluded: true }];
  assert.equal(
    monthSummary(
      facts([{ ...buy, excluded: false }, back], { splits: dropped }),
      { asOf: "2026-03-31" },
    ).netSpendCents,
    0,
  );

  const chosen = tx("chosen", "2026-03-02", 900, {
    categoryId: "bills",
    categorySource: "user",
  });
  assert.equal(
    typeTransactions(facts([buy, chosen])).get("chosen")?.inheritedCategoryId,
    undefined,
  );

  const elsewhere = tx("elsewhere", "2026-03-02", 900, { accountId: "b" });
  assert.equal(
    typeTransactions(facts([buy, elsewhere])).get("elsewhere")?.reason,
    "default",
  );
});

test("a posted row replaces its pending row even if the removal has not been applied", () => {
  const hold = tx("hold", "2026-03-01", -4200, { pending: true });
  const posted = tx("posted", "2026-03-03", -5000, {
    pendingTransactionId: "hold",
  });
  assert.equal(
    monthSummary(facts([hold, posted]), { asOf: "2026-03-31" }).netSpendCents,
    5000,
  );
});

test("two posted rows naming one pending row are asked about", () => {
  const hold = tx("hold", "2026-03-01", -100, { pending: true });
  const rows = ["x", "y"].map((id) =>
    tx(id, "2026-03-02", -100, { pendingTransactionId: "hold" }),
  );
  assert.deepEqual(matchPending([hold], rows).ask, [
    { pendingId: "hold", candidateIds: ["x", "y"] },
  ]);
});

test("Rr: last month's unpaid bill is carried, its late credit is not", () => {
  const occurrence = (id: string, dueDate: string, amountCents: number) => ({
    id,
    recurringId: id,
    dueDate,
    amountCents,
    categoryId: null,
  });
  const occurrences = [
    occurrence("old", "2026-01-05", -1),
    occurrence("bill", "2026-02-05", -700),
    occurrence("credit", "2026-02-05", 300),
  ];
  const f = facts([], {
    occurrences,
    baselines: [
      { categoryId: "food", fromMonth: "2026-01", amountCents: 1000 },
    ],
  });
  const march = monthSummary(f, { asOf: "2026-03-10" });
  assert.equal(march.recurringExpectedCents, 700);
  assert.equal(march.freeToSpendCents, 300);
  assert.equal(march.expectedBackCents, 0, "a late credit is not carried");
  const february = monthSummary(f, { asOf: "2026-03-10", month: "2026-02" });
  assert.equal(february.expectedBackCents, 300);
  // A past month carries the month before it too: 700 - 300 + 1.
  assert.equal(
    monthSummary(f, { asOf: "2026-03-10", month: "2026-02" })
      .recurringExpectedCents,
    401,
  );
  assert.equal(
    monthSummary(f, { asOf: "2026-03-10", month: "2026-04" })
      .recurringExpectedCents,
    0,
  );
});

test("a bill whose matched payment is gone is still expected", () => {
  const occurrences = [
    {
      id: "o",
      recurringId: "r",
      dueDate: "2026-03-02",
      amountCents: -500,
      categoryId: null,
      matchedTransactionId: "hold",
    },
  ];
  const hold = tx("hold", "2026-03-01", -500, { deleted: true });
  assert.equal(
    monthSummary(facts([hold], { occurrences }), { asOf: "2026-03-10" })
      .recurringExpectedCents,
    500,
  );
});

test("pace floor, day of past and future months, unbudgeted and foreign spending", () => {
  const f = facts(
    [
      tx("food", "2026-03-02", -5000, { categoryId: "food" }),
      tx("other", "2026-03-03", -700),
      tx("cad", "2026-03-03", -9, { accountId: "c" }),
    ],
    {
      accounts: [account("a"), account("b"), account("c", "CAD")],
      baselines: [
        { categoryId: "food", fromMonth: "2026-01", amountCents: 1000 },
      ],
      occurrences: [
        {
          id: "o",
          recurringId: "r",
          dueDate: "2026-03-20",
          amountCents: -99999,
          categoryId: null,
        },
      ],
    },
  );
  const march = monthSummary(f, { asOf: "2026-03-02" });
  assert.equal(march.paceCeilingCents, 0);
  assert.equal(march.spentToDateCents, 5000);
  assert.equal(march.nonRecurringSpendCents, 5700);
  assert.equal(march.unbudgetedSpendCents, 700);
  assert.deepEqual(march.foreignAccountIds, ["c"]);
  assert.equal(
    monthSummary(f, { asOf: "2026-03-02", month: "2026-02" }).paceCeilingCents,
    1000,
  );
  assert.equal(
    monthSummary(f, { asOf: "2026-03-02", month: "2026-04" }).paceCeilingCents,
    0,
  );
});

test("duplicate ids and duplicate budgets are refused rather than resolved by order", () => {
  assert.throws(() =>
    monthSummary(
      facts([tx("x", "2026-03-01", -1), tx("x", "2026-03-01", -2)]),
      { asOf: "2026-03-01" },
    ),
  );
  const baseline = { categoryId: "food", fromMonth: "2026-01", amountCents: 1 };
  assert.throws(() =>
    monthSummary(facts([], { baselines: [baseline, baseline] }), {
      asOf: "2026-03-01",
    }),
  );
});

test("the pace ceiling rounds down, even past a half", () => {
  assert.equal(paced(90000, 10, 31), 29032);
  assert.equal(paced(100, 2, 3), 66);
  assert.equal(paced(-100, 2, 3), 0);
});

test("pairing: the other side must be a transfer, a card payment or blank", () => {
  const out = tx("out", "2026-03-05", -500, { plaidPrimary: "TRANSFER_OUT" });
  const into = (extra: Partial<Transaction>) =>
    tx("in", "2026-03-05", 500, { accountId: "b", ...extra });
  const pairs = (other: Transaction) =>
    pairTransfers(facts([out, other])).length;
  assert.equal(pairs(into({})), 1);
  assert.equal(pairs(into({ plaidPrimary: "OTHER" })), 1);
  assert.equal(pairs(into({ plaidPrimary: "INCOME" })), 0);
  assert.equal(pairs(into({ plaidPrimary: "GENERAL_MERCHANDISE" })), 0);
  assert.equal(pairs(into({ categoryId: "food", categorySource: "user" })), 0);
  assert.equal(
    pairs(into({ plaidPrimary: "INCOME", userType: "transfer" })),
    1,
  );
});

test("a card payment is a transfer even when matched as a bill, and still pairs", () => {
  const out = tx("out", "2026-03-05", -500, {
    plaidDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
    plaidPrimary: "LOAN_PAYMENTS",
  });
  const into = tx("in", "2026-03-06", 500, { accountId: "b" });
  const occurrences = [
    {
      id: "o",
      recurringId: "r",
      dueDate: "2026-03-05",
      amountCents: -500,
      categoryId: null,
      matchedTransactionId: "out",
    },
  ];
  const typings = typeTransactions(facts([out, into], { occurrences }));
  assert.equal(typings.get("out")?.reason, "card-payment");
  assert.equal(typings.get("in")?.reason, "transfer-pair");
});

test("refunds are taken oldest first, ties by id", () => {
  const rows = [
    tx("buy", "2026-03-01", -1000),
    tx("b", "2026-03-02", 600),
    tx("a", "2026-03-02", 600),
    tx("c", "2026-03-03", 400),
  ];
  const typings = typeTransactions(facts(rows));
  assert.deepEqual(
    ["a", "b", "c"].map((id) => typings.get(id)?.reason),
    ["refund", "default", "refund"],
  );
});

test("a refund too big for one purchase goes to an older one that can hold it", () => {
  const rows = [
    tx("old", "2026-02-01", -900),
    tx("new", "2026-03-01", -300),
    tx("back", "2026-03-02", 900),
  ];
  assert.equal(typeTransactions(facts(rows)).get("back")?.refundOf, "old");
});

test("overspending says how many months of budget pay it back", () => {
  const plan = {
    baselines: [
      { categoryId: "fun", fromMonth: "2026-01", amountCents: 10000 },
      { categoryId: "none", fromMonth: "2026-01", amountCents: 0 },
      { categoryId: "off", fromMonth: "2026-01", amountCents: 10000 },
    ],
    overrides: [{ categoryId: "fun", month: "2026-04", amountCents: 2500 }],
    rollovers: [
      { categoryId: "fun", startMonth: "2026-03" },
      { categoryId: "none", startMonth: "2026-01" },
      { categoryId: "bare", startMonth: "2026-01" },
    ],
  };
  const months = (id: string, month: string, left: number) =>
    payoffMonths(plan, id, month, left);
  assert.equal(months("fun", "2026-04", -18969), 2);
  assert.equal(months("fun", "2026-04", -10000), 1, "paid to the cent");
  assert.equal(months("fun", "2026-04", -10001), 2);
  assert.equal(months("fun", "2026-03", -12501), 3, "April's own amount");
  assert.equal(months("fun", "2026-04", 0), null);
  assert.equal(months("fun", "2026-02", -100), null, "before rollover starts");
  assert.equal(months("off", "2026-04", -100), null);
  assert.equal(months("none", "2026-04", -100), null, "never");
  assert.equal(months("bare", "2026-04", -100), null, "no budget at all");
  assert.equal(months("fun", "2026-04", -1200000), 120, "ten years");
  assert.equal(months("fun", "2026-04", -1200001), null, "too long to say");
});

test("spending spread from an earlier month is told apart, as is a share left out", () => {
  const f = facts(
    [
      tx("trip", "2026-02-20", -30000, { spreadMonths: 3 }),
      tx("lunch", "2026-03-02", -1500),
    ],
    {
      occurrences: [
        {
          id: "bill",
          recurringId: "r",
          dueDate: "2026-03-05",
          amountCents: -9000,
          categoryId: null,
        },
        {
          id: "share",
          recurringId: "r",
          dueDate: "2026-03-06",
          amountCents: 4000,
          categoryId: null,
          leftOut: true,
        },
      ],
    },
  );
  const march = monthSummary(f, { asOf: "2026-03-10" });
  assert.equal(march.netSpendCents, 11500);
  assert.equal(march.earlierSpendCents, 10000);
  assert.equal(march.recurringExpectedCents, 5000);
  assert.equal(march.expectedBackCents, 0);
  const february = monthSummary(f, { asOf: "2026-03-10", month: "2026-02" });
  assert.equal(february.earlierSpendCents, 0);
});
