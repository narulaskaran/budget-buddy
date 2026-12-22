// Hand-worked scenarios for SPEC section 5 rules the examples do not reach.
import type { Facts, Transaction } from "../types.ts";
import { card, checking, empty, savings } from "./base.ts";
import type { Scenario } from "./types.ts";

const buy = (
  id: string,
  date: string,
  amountCents: number,
  categoryId: string | null,
  extra: Partial<Transaction> = {},
): Transaction => ({
  id,
  accountId: "card",
  date,
  amountCents,
  merchant: `Shop ${id}`,
  pending: false,
  categoryId,
  ...extra,
});

const exclusions: Facts = {
  ...empty,
  groups: [{ id: "living" }, { id: "home" }, { id: "work", excluded: true }],
  categories: [
    { id: "groceries", groupId: "living" },
    { id: "hobbies", groupId: "living", excluded: true },
    { id: "travel", groupId: "work" },
  ],
  baselines: [
    { categoryId: "groceries", fromMonth: "2026-03", amountCents: 50000 },
    { categoryId: "hobbies", fromMonth: "2026-03", amountCents: 20000 },
    { categoryId: "travel", fromMonth: "2026-03", amountCents: 90000 },
  ],
  transactions: [
    buy("kept", "2026-03-02", -1000, "groceries"),
    buy("by-transaction", "2026-03-02", -2000, "groceries", { excluded: true }),
    buy("by-split", "2026-03-02", -3000, "groceries"),
    buy("by-category", "2026-03-02", -4000, "hobbies"),
    buy("by-group", "2026-03-02", -5000, "travel"),
  ],
  splits: [
    {
      id: "keep",
      transactionId: "by-split",
      categoryId: "groceries",
      amountCents: -700,
    },
    {
      id: "drop",
      transactionId: "by-split",
      categoryId: "groceries",
      amountCents: -2300,
      excluded: true,
    },
  ],
};

const refundPurchase = buy("jacket", "2026-01-01", -8000, "groceries", {
  merchant: "Fern Outfitters",
});
const inflow = (
  id: string,
  date: string,
  amountCents: number,
  extra: Partial<Transaction> = {},
): Transaction => ({
  id,
  accountId: "card",
  date,
  amountCents,
  merchant: "Fern Outfitters",
  pending: false,
  categoryId: null,
  ...extra,
});

const moveOut: Transaction = {
  id: "move-out",
  accountId: "checking",
  date: "2026-03-02",
  amountCents: -25000,
  merchant: "Online Transfer",
  pending: false,
  categoryId: null,
  plaidPrimary: "TRANSFER_OUT",
};
const moveIn: Transaction = {
  id: "move-in",
  accountId: "savings",
  date: "2026-03-07",
  amountCents: 25000,
  merchant: "Deposit",
  pending: false,
  categoryId: null,
};
const lateOut: Transaction = {
  ...moveOut,
  id: "late-out",
  amountCents: -40000,
};
const lateIn: Transaction = {
  ...moveIn,
  id: "late-in",
  amountCents: 40000,
  date: "2026-03-08",
  plaidPrimary: "TRANSFER_IN",
};

const bill = (id: string, date: string, amountCents: number): Transaction => ({
  id,
  accountId: "checking",
  date,
  amountCents,
  merchant: "Brightline Electric",
  pending: false,
  categoryId: "utilities",
});
const history: Facts = {
  ...empty,
  transactions: [
    buy("jan", "2026-01-01", -90001, "groceries"),
    bill("jan-power", "2026-01-15", -12000),
    buy("feb", "2026-02-12", -110000, "groceries"),
    buy("mar", "2026-03-03", -20000, "groceries"),
  ],
  occurrences: [
    {
      id: "power-jan",
      recurringId: "power",
      dueDate: "2026-01-15",
      amountCents: -12000,
      categoryId: "utilities",
      matchedTransactionId: "jan-power",
    },
  ],
};
const longHistory: Facts = {
  ...empty,
  budgetingOff: true,
  baselines: [
    { categoryId: "groceries", fromMonth: "2025-01", amountCents: 50000 },
  ],
  transactions: [
    buy("nov", "2025-11-01", -999999, "groceries"),
    buy("dec", "2025-12-05", -10000, "groceries"),
    buy("jan", "2026-01-05", -20000, "groceries"),
    buy("feb", "2026-02-05", -30001, "groceries"),
  ],
};

export const ruleScenarios: Scenario[] = [
  {
    name: "exclusions-at-every-level",
    note: "Counted: 10 + the kept split 7 = 17. Excluded categories (directly or by group) leave B = 500. Free = 500 - 17 = 483.",
    steps: [
      {
        label: "March",
        asOf: "2026-03-31",
        facts: exclusions,
        expected: {
          month: {
            netSpendCents: 1700,
            budgetCents: 50000,
            freeToSpendCents: 48300,
          },
        },
      },
    ],
  },
  {
    name: "spread-odd-amount-over-6",
    note: "10001 / 6 = 1666 truncated; 10001 - 6 * 1666 = 5, so the first month is 1671.",
    steps: [
      {
        label: "spread",
        asOf: "2026-12-31",
        facts: {
          ...empty,
          transactions: [
            buy("tyres", "2026-11-15", -10001, null, { spreadMonths: 6 }),
          ],
        },
        expected: {
          lines: [
            {
              transactionId: "tyres",
              budgetDate: "2026-11-15",
              cashDate: "2026-11-15",
              amountCents: -1671,
              categoryId: null,
            },
            {
              transactionId: "tyres",
              budgetDate: "2026-12-01",
              cashDate: "2026-11-15",
              amountCents: -1666,
              categoryId: null,
            },
            {
              transactionId: "tyres",
              budgetDate: "2027-01-01",
              cashDate: "2026-11-15",
              amountCents: -1666,
              categoryId: null,
            },
            {
              transactionId: "tyres",
              budgetDate: "2027-02-01",
              cashDate: "2026-11-15",
              amountCents: -1666,
              categoryId: null,
            },
            {
              transactionId: "tyres",
              budgetDate: "2027-03-01",
              cashDate: "2026-11-15",
              amountCents: -1666,
              categoryId: null,
            },
            {
              transactionId: "tyres",
              budgetDate: "2027-04-01",
              cashDate: "2026-11-15",
              amountCents: -1666,
              categoryId: null,
            },
          ],
        },
      },
    ],
  },
  {
    name: "spread-positive-amount",
    note: "10000 / 3 = 3333 truncated toward zero, remainder 1 to the first month.",
    steps: [
      {
        label: "spread",
        asOf: "2026-03-31",
        facts: {
          ...empty,
          transactions: [
            buy("rebate", "2026-01-10", 10000, "utilities", {
              spreadMonths: 3,
            }),
          ],
        },
        expected: {
          lines: [
            {
              transactionId: "rebate",
              budgetDate: "2026-01-10",
              cashDate: "2026-01-10",
              amountCents: 3334,
              categoryId: "utilities",
            },
            {
              transactionId: "rebate",
              budgetDate: "2026-02-01",
              cashDate: "2026-01-10",
              amountCents: 3333,
              categoryId: "utilities",
            },
            {
              transactionId: "rebate",
              budgetDate: "2026-03-01",
              cashDate: "2026-01-10",
              amountCents: 3333,
              categoryId: "utilities",
            },
          ],
        },
      },
    ],
  },
  {
    name: "refund-within-90-days",
    note: "January 1 + 90 days = April 1 (30 + 28 + 31 + 1). April 1 is a refund; April 2 is not, so it is a regular inflow with no category, sent to To Review. April net = -(30 + 5) = -35.",
    steps: [
      {
        label: "April",
        asOf: "2026-04-30",
        facts: {
          ...empty,
          transactions: [
            refundPurchase,
            inflow("on-day-90", "2026-04-01", 3000),
            inflow("on-day-91", "2026-04-02", 500, {
              plaidPrimary: "GENERAL_MERCHANDISE",
            }),
          ],
        },
        expected: {
          month: { netSpendCents: -3500 },
          types: {
            "on-day-90": { type: "regular", refundOf: "jacket" },
            "on-day-91": { type: "regular", needsReview: true },
          },
          lines: [
            {
              transactionId: "jacket",
              budgetDate: "2026-01-01",
              cashDate: "2026-01-01",
              amountCents: -8000,
              categoryId: "groceries",
            },
            {
              transactionId: "on-day-90",
              budgetDate: "2026-04-01",
              cashDate: "2026-04-01",
              amountCents: 3000,
              categoryId: "groceries",
            },
            {
              transactionId: "on-day-91",
              budgetDate: "2026-04-02",
              cashDate: "2026-04-02",
              amountCents: 500,
              categoryId: null,
            },
          ],
        },
      },
    ],
  },
  {
    name: "transfer-pairing-and-unpaired-flags",
    note: "Exactly 5 days apart pairs; 6 days does not, leaving both Plaid transfers unanswered (400 out, 400 in).",
    steps: [
      {
        label: "March",
        asOf: "2026-03-31",
        facts: {
          ...empty,
          accounts: [checking, card, savings],
          transactions: [moveOut, moveIn, lateOut, lateIn],
        },
        expected: {
          month: {
            netSpendCents: 0,
            unansweredOutCents: 40000,
            unansweredInCents: 40000,
          },
          types: {
            "move-out": {
              type: "transfer",
              needsReview: false,
              pairedWith: "move-in",
            },
            "move-in": {
              type: "transfer",
              needsReview: false,
              pairedWith: "move-out",
            },
            "late-out": { type: "transfer", needsReview: true },
            "late-in": { type: "transfer", needsReview: true },
          },
        },
      },
    ],
  },
  {
    name: "net-worth-debts-unknown-and-foreign",
    note: "2000 - 2000 - 15000 = -15000. The unknown balance and the CAD account are left out and named.",
    steps: [
      {
        label: "today",
        asOf: "2026-03-10",
        facts: {
          ...empty,
          accounts: [
            checking,
            card,
            {
              id: "car-loan",
              kind: "loan",
              currency: "USD",
              balanceCents: -1500000,
            },
            {
              id: "old-savings",
              kind: "savings",
              currency: "USD",
              balanceCents: null,
            },
            {
              id: "maple-bank",
              kind: "checking",
              currency: "CAD",
              balanceCents: 999900,
            },
          ],
        },
        expected: {
          netWorth: {
            totalCents: -1500000,
            unknownAccountIds: ["old-savings"],
            foreignAccountIds: ["maple-bank"],
          },
        },
      },
    ],
  },
  {
    name: "split-parent-amount-changed",
    note: "Splits -60 and -40 on a parent that is now -110: an uncategorized -10 is added. Total 110.",
    steps: [
      {
        label: "after sync",
        asOf: "2026-03-31",
        facts: {
          ...empty,
          transactions: [buy("tab", "2026-03-05", -11000, "dining")],
          splits: [
            {
              id: "part-a",
              transactionId: "tab",
              categoryId: "groceries",
              amountCents: -6000,
            },
            {
              id: "part-b",
              transactionId: "tab",
              categoryId: "dining",
              amountCents: -4000,
            },
          ],
        },
        expected: {
          month: { netSpendCents: 11000 },
          lines: [
            {
              transactionId: "tab",
              budgetDate: "2026-03-05",
              cashDate: "2026-03-05",
              amountCents: -6000,
              categoryId: "groceries",
            },
            {
              transactionId: "tab",
              budgetDate: "2026-03-05",
              cashDate: "2026-03-05",
              amountCents: -4000,
              categoryId: "dining",
            },
            {
              transactionId: "tab",
              budgetDate: "2026-03-05",
              cashDate: "2026-03-05",
              amountCents: -1000,
              categoryId: null,
            },
          ],
        },
      },
    ],
  },
  {
    name: "no-budget-less-than-three-months",
    note: "Non-recurring months: January 900.01 (the 120 bill is recurring), February 1100. Average = 2000.01 / 2 = 1000.005, rounded down to 1000.00. Pace on March 10 = 100000 * 10 / 31 = 32258.06, rounded down. In January there is no complete month to compare with.",
    steps: [
      {
        label: "March 10",
        asOf: "2026-03-10",
        facts: history,
        expected: {
          month: {
            freeToSpendCents: null,
            paceCeilingCents: null,
            budgetCents: null,
            nonRecurringSpendCents: 20000,
            spentToDateCents: 20000,
            averageCents: 100000,
            averagePaceCents: 32258,
            averageMonths: ["2026-01", "2026-02"],
          },
        },
      },
      {
        label: "first month of history",
        asOf: "2026-01-20",
        facts: history,
        expected: {
          month: {
            averageCents: null,
            averagePaceCents: null,
            averageMonths: [],
          },
        },
      },
    ],
  },
  {
    name: "budgeting-off-uses-last-three-months",
    note: "(100.00 + 200.00 + 300.01) / 3 = 200.0033, rounded down. November is older and unused. Pace on March 31 is the whole average.",
    steps: [
      {
        label: "March 31",
        asOf: "2026-03-31",
        facts: longHistory,
        expected: {
          month: {
            freeToSpendCents: null,
            averageCents: 20000,
            averagePaceCents: 20000,
            averageMonths: ["2025-12", "2026-01", "2026-02"],
          },
        },
      },
    ],
  },
  {
    name: "skipped-occurrence",
    note: "The skipped bill is in neither Rp nor Rr: free = 1500 - 0 - 0 - 0 = 1500. A payment linked to a skipped occurrence is ordinary spending.",
    steps: [
      {
        label: "skipped and unpaid",
        asOf: "2026-03-10",
        facts: {
          ...empty,
          baselines: [
            { categoryId: "rent", fromMonth: "2026-03", amountCents: 150000 },
          ],
          occurrences: [
            {
              id: "rent-mar",
              recurringId: "rent",
              dueDate: "2026-03-01",
              amountCents: -150000,
              categoryId: "rent",
              skipped: true,
            },
          ],
        },
        expected: {
          month: {
            recurringPaidCents: 0,
            recurringExpectedCents: 0,
            freeToSpendCents: 150000,
            paceCeilingCents: 48387,
          },
        },
      },
      {
        label: "skipped but something was paid",
        asOf: "2026-03-10",
        facts: {
          ...empty,
          baselines: [
            { categoryId: "rent", fromMonth: "2026-03", amountCents: 150000 },
          ],
          transactions: [buy("paid", "2026-03-02", -150000, "rent")],
          occurrences: [
            {
              id: "rent-mar",
              recurringId: "rent",
              dueDate: "2026-03-01",
              amountCents: -150000,
              categoryId: "rent",
              skipped: true,
              matchedTransactionId: "paid",
            },
          ],
        },
        expected: {
          month: {
            recurringPaidCents: 0,
            recurringExpectedCents: 0,
            nonRecurringSpendCents: 150000,
            freeToSpendCents: 0,
          },
        },
      },
    ],
  },
];
