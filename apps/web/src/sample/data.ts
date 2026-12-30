// An invented household on 10 March 2026. Nothing here is a real person, shop or
// bank. The figures are the March 10 example of SPEC section 5 (Free to Spend
// $595, S $305, pace ceiling $290.32) with more rows behind the same totals;
// sample.test.ts runs these through packages/domain to prove they agree.
import type { Category, Txn } from "@/types";

export const TODAY = "2026-03-10";
export const MONTH = "2026-03";
export const DAYS_IN_MONTH = 31;

export const categories = {
  groceries: {
    id: "groceries",
    name: "Groceries",
    emoji: "🥦",
    color: 6,
    type: "regular",
  },
  dining: {
    id: "dining",
    name: "Dining out",
    emoji: "🍜",
    color: 2,
    type: "regular",
  },
  transport: {
    id: "transport",
    name: "Getting around",
    emoji: "🚲",
    color: 1,
    type: "regular",
  },
  fun: { id: "fun", name: "Fun", emoji: "🎟️", color: 5, type: "regular" },
  utilities: {
    id: "utilities",
    name: "Utilities",
    emoji: "💡",
    color: 4,
    type: "regular",
  },
  subscriptions: {
    id: "subscriptions",
    name: "Subscriptions",
    emoji: "📺",
    color: 7,
    type: "regular",
  },
  rent: { id: "rent", name: "Rent", emoji: "🏡", color: 3, type: "regular" },
} satisfies Record<string, Category>;

/** Those that are not spending, so have no budget. */
export const otherCategories = {
  pay: { id: "pay", name: "Pay", emoji: "💼", color: 6, type: "income" },
  interest: {
    id: "interest",
    name: "Interest and dividends",
    emoji: "📈",
    color: 3,
    type: "income",
  },
  savings: {
    id: "savings",
    name: "Savings",
    emoji: "🐷",
    color: "other",
    type: "transfer",
  },
  cardPayment: {
    id: "card-payment",
    name: "Card payment",
    emoji: "💳",
    color: "other",
    type: "transfer",
  },
} satisfies Record<string, Category>;

export const allCategories: Category[] = [
  ...Object.values(categories),
  ...Object.values(otherCategories),
];

export type CategoryId = keyof typeof categories;

export const budgets: Record<CategoryId, number> = {
  rent: 150000,
  groceries: 30000,
  dining: 45000,
  transport: 10000,
  fun: 5000,
  utilities: 16000,
  subscriptions: 3000,
};

const txn = (
  id: string,
  date: string,
  merchant: string,
  amountCents: number,
  category: CategoryId | null,
  more: Partial<Txn> = {},
): Txn => ({
  id,
  date,
  merchant,
  amountCents,
  account: "Everyday card",
  category: category && categories[category],
  ...more,
});
const checking = { account: "Joint checking" };

/** Every transaction this month, oldest first. */
export const transactions: Txn[] = [
  txn("rent", "2026-03-01", "Harbor Property Co", -150000, "rent", {
    ...checking,
    recurring: true,
  }),
  txn("pass", "2026-03-02", "Citylink Transit", -6400, "transport"),
  txn("stream", "2026-03-02", "Reelbox", -1200, "subscriptions", {
    recurring: true,
  }),
  txn("pay", "2026-03-02", "Northwind Payroll", 500000, null, {
    ...checking,
    income: true,
  }),
  txn("shop-1", "2026-03-03", "Maple Market", -8640, "groceries"),
  txn("dinner", "2026-03-04", "Copper Spoon Bistro", -4800, "dining"),
  txn("refund", "2026-03-05", "Copper Spoon Bistro", 2500, "dining", {
    refund: true,
  }),
  txn("cinema", "2026-03-06", "Lantern Cinema", -3100, "fun"),
  txn("fuel", "2026-03-07", "Fuel Depot", -2400, "transport", {
    needsReview: true,
  }),
  txn("coffee", "2026-03-08", "Corner Cup", -1460, "dining", {
    needsReview: true,
  }),
  txn("books", "2026-03-08", "Paper Moon Books", -2700, "fun", {
    needsReview: true,
  }),
  txn("shop-2", "2026-03-09", "Maple Market", -3500, "groceries"),
  txn("roommate", "2026-03-09", "Transfer to roommate", -4500, null, {
    ...checking,
    transfer: true,
    needsReview: true,
  }),
];

export interface Bill {
  id: string;
  name: string;
  date: string;
  cents: number;
  category: Category;
}

/** Still expected this month. */
export const upcoming: Bill[] = [
  {
    id: "internet",
    name: "Harbor Broadband",
    date: "2026-03-14",
    cents: 6000,
    category: categories.utilities,
  },
  {
    id: "music",
    name: "Songbird Music",
    date: "2026-03-17",
    cents: 1800,
    category: categories.subscriptions,
  },
  {
    id: "power",
    name: "Lumen Energy",
    date: "2026-03-20",
    cents: 10000,
    category: categories.utilities,
  },
];

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/**
 * The month's figures from the rows above. `asSpending` says the unanswered
 * transfer to the roommate was spending, which then counts like any other purchase.
 */
export function monthFigures(asSpending = false) {
  const spend = transactions.filter(
    (t) => !t.pending && !t.income && (!t.transfer || asSpending),
  );
  const net = (rows: Txn[]) => sum(rows.map((t) => -t.amountCents)) || 0;
  const everyday = spend.filter((t) => !t.recurring);
  const spentCents = net(everyday);
  const paidCents = net(spend.filter((t) => t.recurring));
  const expectedCents = sum(upcoming.map((b) => b.cents));
  const budgetCents = sum(Object.values(budgets));
  const allowanceCents = budgetCents - paidCents - expectedCents;
  const day = Number(TODAY.slice(8));
  const spentByDay = Array.from({ length: day }, (_, i) =>
    net(everyday.filter((t) => Number(t.date.slice(8)) <= i + 1)),
  );
  return {
    day,
    budgetCents,
    spentCents,
    paidCents,
    expectedCents,
    allowanceCents,
    freeCents: allowanceCents - spentCents,
    paceCents: Math.floor((Math.max(0, allowanceCents) * day) / DAYS_IN_MONTH),
    daysLeft: DAYS_IN_MONTH - day + 1,
    spentByDay,
    incomeCents: sum(
      transactions
        .filter((t) => !t.pending && t.income)
        .map((t) => t.amountCents),
    ),
    outCents: spentCents + paidCents,
    expectedIn: (id: CategoryId) =>
      sum(upcoming.filter((b) => b.category.id === id).map((b) => b.cents)),
    spentIn: (id: CategoryId) =>
      net(spend.filter((t) => t.category?.id === id)),
  };
}

/** Six months of history for the gallery's trend and in/out charts. */
export const months = [
  "2025-10",
  "2025-11",
  "2025-12",
  "2026-01",
  "2026-02",
  "2026-03",
];
export const trends = [
  {
    category: categories.groceries,
    cents: [52300, 49800, 61200, 47900, 45600, 46800],
  },
  {
    category: categories.dining,
    cents: [38900, 41200, 52800, 30100, 33400, 29800],
  },
  {
    category: categories.transport,
    cents: [12100, 9800, 14600, 11200, 8900, 10400],
  },
];
export const inOut = [
  [1000000, 681200],
  [1000000, 702500],
  [1180000, 914300],
  [1000000, 655800],
  [1000000, 640100],
  [1000000, 690400],
].map(([inCents, outCents], i) => ({
  month: months[i]!,
  inCents: inCents!,
  outCents: outCents!,
}));
