// Hand-worked scenarios for the transaction type order of SPEC section 5.
import type { Account, Facts, Transaction } from "../types.ts";
import { card, checking, empty, savings } from "./base.ts";
import type { Scenario } from "./types.ts";

const row = (
  id: string,
  accountId: string,
  date: string,
  amountCents: number,
  extra: Partial<Transaction> = {},
): Transaction => ({
  id,
  accountId,
  date,
  amountCents,
  merchant: `Shop ${id}`,
  pending: false,
  categoryId: null,
  ...extra,
});

// --- Card payment that looks like a bill ------------------------------------
const cardPayment = {
  plaidPrimary: "LOAN_PAYMENTS",
  plaidDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
};
const cardBill: Facts = {
  ...empty,
  transactions: [
    row("buy", "card", "2026-03-02", -80000, { categoryId: "groceries" }),
    row("pay-out", "checking", "2026-03-05", -80000, cardPayment),
    row("pay-in", "card", "2026-03-06", 80000, cardPayment),
  ],
  occurrences: [
    {
      id: "autopay-mar",
      recurringId: "autopay",
      dueDate: "2026-03-05",
      amountCents: -80000,
      categoryId: null,
      matchedTransactionId: "pay-out",
    },
  ],
};

// --- Loan payment -----------------------------------------------------------
const loan: Account = {
  id: "mortgage",
  kind: "loan",
  currency: "USD",
  balanceCents: -30000000,
};
const mortgageOut = row("house-out", "checking", "2026-03-01", -200000, {
  categoryId: "rent",
  plaidPrimary: "LOAN_PAYMENTS",
  plaidDetailed: "LOAN_PAYMENTS_MORTGAGE_PAYMENT",
});
const mortgageIn = row("house-in", "mortgage", "2026-03-02", 200000);
const loanFacts: Facts = {
  ...empty,
  accounts: [checking, card, savings, loan],
};

// --- Coincidences that must not pair ----------------------------------------
const furniture = row("sofa", "card", "2026-03-02", -50000, {
  plaidPrimary: "HOME_IMPROVEMENT",
});
const transferIn = row("deposit", "savings", "2026-03-04", 50000, {
  plaidPrimary: "TRANSFER_IN",
});
const paycheck = row("paycheck", "checking", "2026-03-02", 50000, {
  plaidPrimary: "INCOME",
});
const transferOut = row("sent", "savings", "2026-03-03", -50000, {
  plaidPrimary: "TRANSFER_OUT",
});

// --- Refunds ----------------------------------------------------------------
const jacket = row("jacket", "card", "2026-03-01", -8000, {
  merchant: "Fern Outfitters",
  categoryId: "groceries",
});
const fern = (
  id: string,
  date: string,
  amountCents: number,
  extra: Partial<Transaction> = {},
): Transaction =>
  row(id, "card", date, amountCents, { merchant: "Fern Outfitters", ...extra });

export const typeScenarios: Scenario[] = [
  {
    name: "card-payment-beats-recurring-match",
    note: "Only the 800 purchase counts. The payment is a transfer although matched as a bill, so Rp = 0 and Rr = 0.",
    steps: [
      {
        label: "March",
        asOf: "2026-03-31",
        facts: cardBill,
        expected: {
          month: {
            netSpendCents: 80000,
            recurringPaidCents: 0,
            recurringExpectedCents: 0,
          },
          types: {
            "pay-out": { type: "transfer", pairedWith: "pay-in" },
            "pay-in": { type: "transfer" },
          },
        },
      },
    ],
  },
  {
    name: "mortgage-payment-counts-once",
    note: "2000 leaves checking and arrives on the loan. It counts 2000, on the paying side: never 0 and never netted out.",
    steps: [
      {
        label: "no bill detected",
        asOf: "2026-03-31",
        facts: { ...loanFacts, transactions: [mortgageOut, mortgageIn] },
        expected: {
          month: {
            netSpendCents: 200000,
            unansweredOutCents: 0,
            unansweredInCents: 0,
          },
          types: {
            "house-out": { type: "regular" },
            "house-in": { type: "transfer", needsReview: false },
          },
        },
      },
      {
        label: "both sides matched as the bill and its receipt",
        asOf: "2026-03-31",
        facts: {
          ...loanFacts,
          transactions: [mortgageOut, mortgageIn],
          occurrences: [
            {
              id: "house-mar",
              recurringId: "house",
              dueDate: "2026-03-01",
              amountCents: -200000,
              categoryId: "rent",
              matchedTransactionId: "house-out",
            },
            {
              id: "loan-mar",
              recurringId: "loan",
              dueDate: "2026-03-01",
              amountCents: 200000,
              categoryId: null,
              matchedTransactionId: "house-in",
            },
          ],
        },
        expected: {
          month: {
            netSpendCents: 200000,
            recurringPaidCents: 200000,
            recurringExpectedCents: 0,
          },
        },
      },
      {
        label: "paying side blank, loan side called a transfer",
        asOf: "2026-03-31",
        facts: {
          ...loanFacts,
          transactions: [
            row("blank-out", "checking", "2026-03-01", -200000),
            { ...mortgageIn, plaidPrimary: "TRANSFER_IN" },
          ],
        },
        expected: { month: { netSpendCents: 200000, unansweredInCents: 0 } },
      },
    ],
  },
  {
    name: "recurring-bill-never-pairs",
    note: "1500 rent matched as a bill stays spending although an equal transfer arrives elsewhere. The arrival is unpaired and asked about, so net 1500.",
    steps: [
      {
        label: "March",
        asOf: "2026-03-31",
        facts: {
          ...empty,
          transactions: [
            row("zelle-rent", "checking", "2026-03-01", -150000, {
              plaidPrimary: "TRANSFER_OUT",
              categoryId: "rent",
            }),
            row("arrival", "savings", "2026-03-02", 150000, {
              plaidPrimary: "TRANSFER_IN",
            }),
          ],
          occurrences: [
            {
              id: "rent-mar",
              recurringId: "rent",
              dueDate: "2026-03-01",
              amountCents: -150000,
              categoryId: "rent",
              matchedTransactionId: "zelle-rent",
            },
          ],
        },
        expected: {
          month: {
            netSpendCents: 150000,
            recurringPaidCents: 150000,
            unansweredInCents: 150000,
          },
          types: {
            "zelle-rent": { type: "regular" },
            arrival: { type: "transfer", needsReview: true },
          },
        },
      },
    ],
  },
  {
    name: "coincidences-do-not-pair",
    note: "A 500 purchase and a 500 paycheck each have an equal opposite transfer nearby. Neither pairs: the purchase counts, the paycheck is income, and the lone transfers are asked about.",
    steps: [
      {
        label: "purchase and a transfer in",
        asOf: "2026-03-31",
        facts: { ...empty, transactions: [furniture, transferIn] },
        expected: {
          month: {
            netSpendCents: 50000,
            unansweredInCents: 50000,
            unansweredOutCents: 0,
          },
          types: {
            sofa: { type: "regular" },
            deposit: { type: "transfer", needsReview: true },
          },
        },
      },
      {
        label: "paycheck and a transfer out",
        asOf: "2026-03-31",
        facts: { ...empty, transactions: [paycheck, transferOut] },
        expected: {
          month: {
            netSpendCents: 0,
            unansweredInCents: 0,
            unansweredOutCents: 50000,
          },
          types: {
            paycheck: { type: "income" },
            sent: { type: "transfer", needsReview: true },
          },
        },
      },
      {
        label: "Plaid's OTHER does pair",
        asOf: "2026-03-31",
        facts: {
          ...empty,
          transactions: [transferOut, { ...paycheck, plaidPrimary: "OTHER" }],
        },
        expected: {
          month: { netSpendCents: 0, unansweredOutCents: 0 },
          types: { paycheck: { type: "transfer", pairedWith: "sent" } },
        },
      },
    ],
  },
  {
    name: "paycheck-and-zelle-are-not-refunds",
    note: "A 10 purchase from the employer, then a 5000 paycheck and a 5 INCOME row: income, net 10. A 20 Zelle purchase answered as spending, then 20 by Zelle in: an unpaired transfer, net 20.",
    steps: [
      {
        label: "employer",
        asOf: "2026-03-31",
        facts: {
          ...empty,
          transactions: [
            row("snack", "checking", "2026-03-01", -1000, {
              merchant: "Northwind",
            }),
            row("salary", "checking", "2026-03-02", 500000, {
              merchant: "Northwind",
              plaidPrimary: "INCOME",
            }),
            row("bonus", "checking", "2026-03-03", 500, {
              merchant: "Northwind",
              plaidPrimary: "INCOME",
            }),
          ],
        },
        expected: {
          month: { netSpendCents: 1000 },
          types: { salary: { type: "income" }, bonus: { type: "income" } },
        },
      },
      {
        label: "Zelle",
        asOf: "2026-03-31",
        facts: {
          ...empty,
          transactions: [
            row("lent", "checking", "2026-03-01", -2000, {
              merchant: "Zelle",
              userType: "regular",
            }),
            row("repaid", "checking", "2026-03-10", 2000, {
              merchant: "Zelle",
              plaidPrimary: "TRANSFER_IN",
            }),
          ],
        },
        expected: {
          month: { netSpendCents: 2000, unansweredInCents: 2000 },
          types: { repaid: { type: "transfer", needsReview: true } },
        },
      },
    ],
  },
  {
    name: "refunds-cannot-exceed-the-purchase",
    note: "80 bought. 50 back is a refund (30 left). 40 is more than 30, so it is a plain inflow to review. 30 is a refund (0 left). 0.01 more is not. All four still lower spending: 80 - 50 - 40 - 30 - 0.01 = -40.01.",
    steps: [
      {
        label: "March",
        asOf: "2026-03-31",
        facts: {
          ...empty,
          transactions: [
            jacket,
            fern("back-50", "2026-03-02", 5000),
            fern("back-40", "2026-03-03", 4000),
            fern("back-30", "2026-03-04", 3000),
            fern("back-cent", "2026-03-05", 1),
          ],
        },
        expected: {
          month: { netSpendCents: -4001 },
          types: {
            "back-50": {
              type: "regular",
              needsReview: false,
              refundOf: "jacket",
            },
            "back-40": { type: "regular", needsReview: true },
            "back-30": {
              type: "regular",
              needsReview: false,
              refundOf: "jacket",
            },
            "back-cent": { type: "regular", needsReview: true },
          },
          lines: [
            {
              transactionId: "jacket",
              budgetDate: "2026-03-01",
              cashDate: "2026-03-01",
              amountCents: -8000,
              categoryId: "groceries",
            },
            {
              transactionId: "back-50",
              budgetDate: "2026-03-02",
              cashDate: "2026-03-02",
              amountCents: 5000,
              categoryId: "groceries",
            },
            {
              transactionId: "back-40",
              budgetDate: "2026-03-03",
              cashDate: "2026-03-03",
              amountCents: 4000,
              categoryId: null,
            },
            {
              transactionId: "back-30",
              budgetDate: "2026-03-04",
              cashDate: "2026-03-04",
              amountCents: 3000,
              categoryId: "groceries",
            },
            {
              transactionId: "back-cent",
              budgetDate: "2026-03-05",
              cashDate: "2026-03-05",
              amountCents: 1,
              categoryId: null,
            },
          ],
        },
      },
    ],
  },
  {
    name: "unexplained-inflows-are-asked-about",
    note: "A 25 inflow with no category lowers spending by 25 and goes to To Review. Once the user says what it is, it does not.",
    steps: [
      {
        label: "uncategorized",
        asOf: "2026-03-31",
        facts: {
          ...empty,
          transactions: [row("gift", "checking", "2026-03-02", 2500)],
        },
        expected: {
          month: { netSpendCents: -2500 },
          types: { gift: { type: "regular", needsReview: true } },
        },
      },
      {
        label: "typed by the user",
        asOf: "2026-03-31",
        facts: {
          ...empty,
          transactions: [
            row("gift", "checking", "2026-03-02", 2500, { userType: "income" }),
          ],
        },
        expected: {
          month: { netSpendCents: 0 },
          types: { gift: { type: "income", needsReview: false } },
        },
      },
    ],
  },
];
