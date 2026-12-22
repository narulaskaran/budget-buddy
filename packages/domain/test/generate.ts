// Random ledger facts, drawn from few amounts, merchants and days so that
// pairs, refunds and pending candidates collide often.
import type { Facts, Occurrence, Split, Transaction } from "../src/index.ts";
import type { Random } from "./random.ts";

export const AMOUNTS = [
  -10001, -5000, -4200, -2500, -999, 999, 2500, 4200, 5000, 10001,
];

export const date = (r: Random): string =>
  `2026-0${r.int(1, 3)}-${String(r.int(1, 12)).padStart(2, "0")}`;

export function transaction(r: Random, id: string): Transaction {
  const t: Transaction = {
    id,
    accountId: r.pick(["checking", "card", "savings", "abroad", "loan"]),
    date: date(r),
    amountCents: r.pick(AMOUNTS),
    merchant: r.pick(["Maple Market", "Fern Outfitters", "Deposit"]),
    pending: r.chance(0.2),
    categoryId: r.pick(["groceries", "dining", "hidden", null]),
  };
  const plaid = r.pick([
    undefined,
    undefined,
    undefined,
    "TRANSFER_IN",
    "TRANSFER_OUT",
    "INCOME",
    "LOAN_PAYMENTS",
    "OTHER",
    "GENERAL_MERCHANDISE",
  ]);
  if (plaid) t.plaidPrimary = plaid;
  if (plaid === "LOAN_PAYMENTS")
    t.plaidDetailed = "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT";
  if (r.chance(0.05)) t.userType = r.pick(["regular", "transfer", "income"]);
  if (r.chance(0.05)) t.excluded = true;
  if (r.chance(0.05)) t.deleted = true;
  if (r.chance(0.1)) t.spreadMonths = r.pick([3, 6, 12]);
  return t;
}

export function facts(r: Random): Facts {
  const transactions = Array.from({ length: r.int(0, 25) }, (_, i) =>
    transaction(r, `t${i}`),
  );
  const splits: Split[] = [];
  for (const t of transactions) {
    if (!r.chance(0.15)) continue;
    const first = r.int(-6000, 6000);
    // Sometimes stale: the parts no longer sum to the parent.
    const second =
      t.amountCents - first + (r.chance(0.3) ? r.int(-500, 500) : 0);
    splits.push({
      id: `${t.id}-a`,
      transactionId: t.id,
      categoryId: "groceries",
      amountCents: first,
    });
    splits.push({
      id: `${t.id}-b`,
      transactionId: t.id,
      categoryId: r.pick(["dining", null]),
      amountCents: second,
    });
  }
  const occurrences: Occurrence[] = Array.from(
    { length: r.int(0, 6) },
    (_, i) => {
      const o: Occurrence = {
        id: `o${i}`,
        recurringId: `r${i}`,
        dueDate: date(r),
        amountCents: r.pick(AMOUNTS),
        categoryId: r.pick(["dining", "hidden", null]),
      };
      if (r.chance(0.15)) o.skipped = true;
      // Each occurrence has its own payment, or none, or one that no longer exists.
      if (r.chance(0.6))
        o.matchedTransactionId = r.chance(0.9) ? `t${i}` : "gone";
      return o;
    },
  );
  return {
    accounts: [
      {
        id: "checking",
        kind: "checking",
        currency: "USD",
        balanceCents: r.pick([null, 100, -200]),
      },
      { id: "card", kind: "credit", currency: "USD", balanceCents: -300 },
      { id: "savings", kind: "savings", currency: "USD", balanceCents: 400 },
      { id: "abroad", kind: "cash", currency: "CAD", balanceCents: 500 },
      { id: "loan", kind: "loan", currency: "USD", balanceCents: -900 },
    ],
    groups: [{ id: "living" }, { id: "off", excluded: true }],
    categories: [
      { id: "groceries", groupId: "living" },
      { id: "dining", groupId: "living" },
      { id: "hidden", groupId: "off" },
    ],
    transactions,
    splits,
    baselines: [
      { categoryId: "groceries", fromMonth: "2026-01", amountCents: 30000 },
      { categoryId: "groceries", fromMonth: "2026-03", amountCents: 40000 },
    ],
    overrides: [{ categoryId: "dining", month: "2026-02", amountCents: 10000 }],
    rollovers: [{ categoryId: "groceries", startMonth: "2026-01" }],
    occurrences,
    budgetingOff: r.chance(0.2),
  };
}

export const shuffled = (r: Random, f: Facts): Facts => ({
  ...f,
  accounts: r.shuffle(f.accounts),
  groups: r.shuffle(f.groups),
  categories: r.shuffle(f.categories),
  transactions: r.shuffle(f.transactions),
  splits: r.shuffle(f.splits),
  baselines: r.shuffle(f.baselines),
  overrides: r.shuffle(f.overrides),
  rollovers: r.shuffle(f.rollovers),
  occurrences: r.shuffle(f.occurrences),
});
