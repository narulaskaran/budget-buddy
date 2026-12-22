// The worked examples of SPEC section 5, one scenario per table row, in order.
import type { Facts, Transaction } from "../types.ts";
import { card, checking, empty } from "./base.ts";
import type { Scenario } from "./types.ts";

// --- March 10 ---------------------------------------------------------------
const march: Facts = {
  ...empty,
  baselines: [
    { categoryId: "groceries", fromMonth: "2026-01", amountCents: 60000 },
    { categoryId: "dining", fromMonth: "2026-01", amountCents: 40000 },
    { categoryId: "rent", fromMonth: "2026-01", amountCents: 150000 },
  ],
  transactions: [
    // February dinner, so that March's inflow is recognised as its refund.
    {
      id: "dinner",
      accountId: "card",
      date: "2026-02-20",
      amountCents: -6000,
      merchant: "Copper Spoon Bistro",
      pending: false,
      categoryId: "dining",
    },
    {
      id: "rent",
      accountId: "checking",
      date: "2026-03-01",
      amountCents: -150000,
      merchant: "Harbor Property Co",
      pending: false,
      categoryId: "rent",
    },
    {
      id: "paycheck",
      accountId: "checking",
      date: "2026-03-02",
      amountCents: 500000,
      merchant: "Northwind Payroll",
      pending: false,
      categoryId: null,
      plaidPrimary: "INCOME",
      plaidDetailed: "INCOME_WAGES",
    },
    {
      id: "shop-1",
      accountId: "card",
      date: "2026-03-03",
      amountCents: -20000,
      merchant: "Maple Market",
      pending: false,
      categoryId: "groceries",
    },
    {
      id: "refund",
      accountId: "card",
      date: "2026-03-05",
      amountCents: 2500,
      merchant: "Copper Spoon Bistro",
      pending: false,
      categoryId: null,
    },
    {
      id: "shop-2",
      accountId: "card",
      date: "2026-03-09",
      amountCents: -13000,
      merchant: "Maple Market",
      pending: true,
      categoryId: "groceries",
    },
  ],
  occurrences: [
    {
      id: "rent-mar",
      recurringId: "rent",
      dueDate: "2026-03-01",
      amountCents: -150000,
      categoryId: "rent",
      matchedTransactionId: "rent",
    },
    {
      id: "power-mar",
      recurringId: "power",
      dueDate: "2026-03-20",
      amountCents: -10000,
      categoryId: "utilities",
    },
  ],
};

// --- Shared rent ------------------------------------------------------------
const sharedRentBase: Facts = {
  ...empty,
  baselines: [
    { categoryId: "rent", fromMonth: "2026-01", amountCents: 200000 },
  ],
};
const rentPayment: Transaction = {
  id: "rent",
  accountId: "checking",
  date: "2026-03-01",
  amountCents: -200000,
  merchant: "Harbor Property Co",
  pending: false,
  categoryId: "rent",
};
const roommatePayment: Transaction = {
  id: "roommate",
  accountId: "checking",
  date: "2026-03-04",
  amountCents: 100000,
  merchant: "Roommate",
  pending: false,
  categoryId: "rent",
  categorySource: "user",
  plaidPrimary: "TRANSFER_IN",
  plaidDetailed: "TRANSFER_IN_ACCOUNT_TRANSFER",
};

// --- Card payment -----------------------------------------------------------
const purchases: Transaction[] = [
  {
    id: "buy-1",
    accountId: "card",
    date: "2026-02-05",
    amountCents: -30000,
    merchant: "Maple Market",
    pending: false,
    categoryId: "groceries",
  },
  {
    id: "buy-2",
    accountId: "card",
    date: "2026-02-18",
    amountCents: -50000,
    merchant: "Copper Spoon Bistro",
    pending: false,
    categoryId: "dining",
  },
];
const paidFromChecking: Transaction = {
  id: "pay-out",
  accountId: "checking",
  date: "2026-03-01",
  amountCents: -80000,
  merchant: "Card Autopay",
  pending: false,
  categoryId: null,
  plaidPrimary: "LOAN_PAYMENTS",
  plaidDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
};
const receivedByCard: Transaction = {
  id: "pay-in",
  accountId: "card",
  date: "2026-03-03",
  amountCents: 80000,
  merchant: "Payment Received",
  pending: false,
  categoryId: null,
  plaidPrimary: "LOAN_PAYMENTS",
  plaidDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
};

// --- Rollover ---------------------------------------------------------------
const grocery = (
  id: string,
  date: string,
  amountCents: number,
): Transaction => ({
  id,
  accountId: "card",
  date,
  amountCents,
  merchant: "Maple Market",
  pending: false,
  categoryId: "groceries",
});
const rolloverFacts: Facts = {
  ...empty,
  baselines: [
    { categoryId: "groceries", fromMonth: "2025-09", amountCents: 60000 },
  ],
  overrides: [
    { categoryId: "groceries", month: "2026-05", amountCents: 50000 },
  ],
  rollovers: [{ categoryId: "groceries", startMonth: "2026-03" }],
  transactions: [
    // Six earlier months, each under budget: reading any would add rollover.
    grocery("sep", "2025-09-10", -10000),
    grocery("oct", "2025-10-10", -10000),
    grocery("nov", "2025-11-10", -10000),
    grocery("dec", "2025-12-10", -10000),
    grocery("jan", "2026-01-10", -10000),
    grocery("feb", "2026-02-10", -10000),
    grocery("mar", "2026-03-10", -50000),
    grocery("apr", "2026-04-10", -75000),
  ],
};

// --- Pending to posted ------------------------------------------------------
const hold: Transaction = {
  id: "hold",
  accountId: "card",
  date: "2026-03-02",
  amountCents: -4200,
  merchant: "Copper Spoon Bistro",
  pending: true,
  categoryId: "dining",
};
const posted: Transaction = {
  id: "posted",
  accountId: "card",
  date: "2026-03-04",
  amountCents: -5000,
  merchant: "Copper Spoon Bistro",
  pending: false,
  categoryId: "dining",
  pendingTransactionId: "hold",
};

const zelle: Transaction = {
  id: "zelle",
  accountId: "checking",
  date: "2026-03-01",
  amountCents: -150000,
  merchant: "Zelle rent payment",
  pending: false,
  categoryId: null,
  plaidPrimary: "TRANSFER_OUT",
  plaidDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER",
};

const oneHundred: Transaction = {
  id: "buy",
  accountId: "card",
  date: "2026-01-31",
  amountCents: -10000,
  merchant: "Lantern Hardware",
  pending: false,
  categoryId: "utilities",
};

export const specScenarios: Scenario[] = [
  {
    name: "march-10-free-to-spend",
    note: "B = 600 + 400 + 1500 = 2500. S = 200 + 130 - 25 = 305. Rp = 1500. Rr = 100. Free = 2500 - 305 - 1500 - 100 = 595. Pace = (2500 - 1500 - 100) * 10 / 31 = 290.3225..., rounded down.",
    steps: [
      {
        label: "March 10",
        asOf: "2026-03-10",
        facts: march,
        expected: {
          month: {
            budgetCents: 250000,
            nonRecurringSpendCents: 30500,
            recurringPaidCents: 150000,
            recurringExpectedCents: 10000,
            netSpendCents: 180500,
            spentToDateCents: 30500,
            freeToSpendCents: 59500,
            paceCeilingCents: 29032,
            unbudgetedSpendCents: 0,
          },
        },
      },
    ],
  },
  {
    name: "shared-rent-expected-credit",
    note: "Before the credit: Rp = 2000, Rr = -1000, free = 2000 - 0 - 2000 + 1000 = 1000. After it: Rp = 2000 - 1000 = 1000, Rr = 0, free = 1000.",
    steps: [
      {
        label: "rent paid, credit expected",
        asOf: "2026-03-02",
        facts: {
          ...sharedRentBase,
          transactions: [rentPayment],
          occurrences: [
            {
              id: "rent-mar",
              recurringId: "rent",
              dueDate: "2026-03-01",
              amountCents: -200000,
              categoryId: "rent",
              matchedTransactionId: "rent",
            },
            {
              id: "share-mar",
              recurringId: "rent-share",
              dueDate: "2026-03-03",
              amountCents: 100000,
              categoryId: "rent",
            },
          ],
        },
        expected: {
          month: {
            recurringPaidCents: 200000,
            recurringExpectedCents: -100000,
            nonRecurringSpendCents: 0,
            freeToSpendCents: 100000,
          },
        },
      },
      {
        label: "credit arrived",
        asOf: "2026-03-04",
        facts: {
          ...sharedRentBase,
          transactions: [rentPayment, roommatePayment],
          occurrences: [
            {
              id: "rent-mar",
              recurringId: "rent",
              dueDate: "2026-03-01",
              amountCents: -200000,
              categoryId: "rent",
              matchedTransactionId: "rent",
            },
            {
              id: "share-mar",
              recurringId: "rent-share",
              dueDate: "2026-03-03",
              amountCents: 100000,
              categoryId: "rent",
              matchedTransactionId: "roommate",
            },
          ],
        },
        expected: {
          month: {
            recurringPaidCents: 100000,
            recurringExpectedCents: 0,
            nonRecurringSpendCents: 0,
            freeToSpendCents: 100000,
          },
          types: { roommate: { type: "regular", needsReview: false } },
        },
      },
    ],
  },
  {
    name: "card-payment-is-not-spending",
    note: "February = 300 + 500 = 800. Both sides of the payment are transfers, so March = 0 before and after the card side arrives.",
    steps: [
      {
        label: "end of February",
        asOf: "2026-02-28",
        facts: { ...empty, transactions: purchases },
        expected: { month: { netSpendCents: 80000 } },
      },
      {
        label: "March 1, checking side only",
        asOf: "2026-03-01",
        facts: { ...empty, transactions: [...purchases, paidFromChecking] },
        expected: {
          month: { netSpendCents: 0, unansweredOutCents: 0 },
          types: { "pay-out": { type: "transfer", needsReview: false } },
        },
      },
      {
        label: "March 2, still waiting",
        asOf: "2026-03-02",
        facts: { ...empty, transactions: [...purchases, paidFromChecking] },
        expected: { month: { netSpendCents: 0 } },
      },
      {
        label: "March 3, card side arrives",
        asOf: "2026-03-03",
        facts: {
          ...empty,
          transactions: [...purchases, paidFromChecking, receivedByCard],
        },
        expected: {
          month: { netSpendCents: 0 },
          types: {
            "pay-out": { type: "transfer", pairedWith: "pay-in" },
            "pay-in": { type: "transfer", pairedWith: "pay-out" },
          },
        },
      },
      {
        label: "February seen after the payment",
        asOf: "2026-03-31",
        facts: {
          ...empty,
          transactions: [...purchases, paidFromChecking, receivedByCard],
        },
        expected: { monthOf: "2026-02", month: { netSpendCents: 80000 } },
      },
    ],
  },
  {
    name: "rollover-from-march",
    note: "March: 600 (start month, no rollover in). April: 600 + (600 - 500) = 700. May: override 500 + (700 - 750) = 450.",
    steps: [
      {
        label: "March",
        asOf: "2026-03-31",
        facts: rolloverFacts,
        expected: {
          effectiveCents: { groceries: 60000 },
          month: { netSpendCents: 50000 },
        },
      },
      {
        label: "April",
        asOf: "2026-04-30",
        facts: rolloverFacts,
        expected: {
          effectiveCents: { groceries: 70000 },
          month: { netSpendCents: 75000 },
        },
      },
      {
        label: "May",
        asOf: "2026-05-31",
        facts: rolloverFacts,
        expected: {
          effectiveCents: { groceries: 45000 },
          month: { budgetCents: 45000 },
        },
      },
    ],
  },
  {
    name: "spread-100-over-3-months",
    note: "10000 / 3 = 3333 truncated, remainder 1 to the first month: 3334, 3333, 3333. Later months are dated the 1st.",
    steps: [
      {
        label: "spread",
        asOf: "2026-03-31",
        facts: { ...empty, transactions: [{ ...oneHundred, spreadMonths: 3 }] },
        expected: {
          lines: [
            {
              transactionId: "buy",
              budgetDate: "2026-01-31",
              cashDate: "2026-01-31",
              amountCents: -3334,
              categoryId: "utilities",
            },
            {
              transactionId: "buy",
              budgetDate: "2026-02-01",
              cashDate: "2026-01-31",
              amountCents: -3333,
              categoryId: "utilities",
            },
            {
              transactionId: "buy",
              budgetDate: "2026-03-01",
              cashDate: "2026-01-31",
              amountCents: -3333,
              categoryId: "utilities",
            },
          ],
        },
      },
    ],
  },
  {
    name: "split-60-40",
    note: "60 + 40 = 100, and the unsplit parent is not emitted as well.",
    steps: [
      {
        label: "split",
        asOf: "2026-01-31",
        facts: {
          ...empty,
          transactions: [oneHundred],
          splits: [
            {
              id: "part-a",
              transactionId: "buy",
              categoryId: "groceries",
              amountCents: -6000,
            },
            {
              id: "part-b",
              transactionId: "buy",
              categoryId: "dining",
              amountCents: -4000,
            },
          ],
        },
        expected: {
          month: { netSpendCents: 10000 },
          lines: [
            {
              transactionId: "buy",
              budgetDate: "2026-01-31",
              cashDate: "2026-01-31",
              amountCents: -6000,
              categoryId: "groceries",
            },
            {
              transactionId: "buy",
              budgetDate: "2026-01-31",
              cashDate: "2026-01-31",
              amountCents: -4000,
              categoryId: "dining",
            },
          ],
        },
      },
    ],
  },
  {
    name: "pending-42-posts-as-50",
    note: "Spend is the hold (42), then the posted row (50). The hold is removed in the same sync, so never 92.",
    steps: [
      {
        label: "pending",
        asOf: "2026-03-02",
        facts: { ...empty, transactions: [hold] },
        expected: { month: { netSpendCents: 4200 } },
      },
      {
        label: "posted",
        asOf: "2026-03-04",
        facts: { ...empty, transactions: [{ ...hold, deleted: true }, posted] },
        expected: { month: { netSpendCents: 5000 } },
      },
    ],
  },
  {
    name: "net-worth-checking-card-brokerage",
    note: "2000 - 2000 + 10000 = 10000. The 9500 of stock explains the brokerage balance and is not added.",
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
              id: "brokerage",
              kind: "investment",
              currency: "USD",
              balanceCents: 1000000,
            },
          ],
        },
        // Explains the brokerage balance; net worth never adds it.
        holdings: [{ accountId: "brokerage", valueCents: 950000 }],
        expected: {
          netWorth: {
            totalCents: 1000000,
            unknownAccountIds: [],
            foreignAccountIds: [],
          },
        },
      },
    ],
  },
  {
    name: "unpaired-zelle-rent",
    note: 'Unpaired transfer: not spending, but flagged with its 1500. After the answer "spending": 1500.',
    steps: [
      {
        label: "unanswered",
        asOf: "2026-03-02",
        facts: { ...empty, transactions: [zelle] },
        expected: {
          month: { netSpendCents: 0, unansweredOutCents: 150000 },
          types: { zelle: { type: "transfer", needsReview: true } },
        },
      },
      {
        label: 'answered "spending"',
        asOf: "2026-03-02",
        facts: { ...empty, transactions: [{ ...zelle, userType: "regular" }] },
        expected: {
          month: { netSpendCents: 150000, unansweredOutCents: 0 },
          types: { zelle: { type: "regular", needsReview: false } },
        },
      },
    ],
  },
];
