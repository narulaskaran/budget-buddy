import { describe, expect, test } from "vitest";
import { monthSummary } from "../../../../packages/domain/src/index.ts";
import type { Facts } from "../../../../packages/domain/src/types.ts";
import {
  budgets,
  categories,
  monthFigures,
  TODAY,
  transactions,
  upcoming,
} from "./data.ts";

const facts = (asSpending: boolean): Facts => ({
  accounts: ["Everyday card", "Joint checking"].map((id) => ({
    id,
    kind: id === "Joint checking" ? ("checking" as const) : ("credit" as const),
    currency: "USD",
    balanceCents: 0,
  })),
  groups: [{ id: "all" }],
  categories: Object.keys(categories).map((id) => ({ id, groupId: "all" })),
  transactions: [
    // February, so that March's inflow is recognised as its refund.
    {
      id: "february-dinner",
      accountId: "Everyday card",
      date: "2026-02-20",
      amountCents: -6000,
      merchant: "Copper Spoon Bistro",
      pending: false,
      categoryId: "dining",
    },
    ...transactions.map((t) => ({
      id: t.id,
      accountId: t.account,
      date: t.date,
      amountCents: t.amountCents,
      merchant: t.merchant,
      pending: t.pending ?? false,
      categoryId: t.category?.id ?? null,
      plaidPrimary: t.income
        ? "INCOME"
        : t.transfer
          ? "TRANSFER_OUT"
          : undefined,
      userType: t.transfer && asSpending ? ("regular" as const) : undefined,
    })),
  ],
  splits: [],
  baselines: Object.entries(budgets).map(([categoryId, amountCents]) => ({
    categoryId,
    fromMonth: "2026-01",
    amountCents,
  })),
  overrides: [],
  rollovers: [],
  occurrences: [
    ...transactions
      .filter((t) => t.recurring)
      .map((t) => ({
        id: `${t.id}-mar`,
        recurringId: t.id,
        dueDate: t.date,
        amountCents: t.amountCents,
        categoryId: t.category!.id,
        matchedTransactionId: t.id,
      })),
    ...upcoming.map((bill) => ({
      id: bill.id,
      recurringId: bill.id,
      dueDate: bill.date,
      amountCents: -bill.cents,
      categoryId: bill.category.id,
    })),
  ],
});

describe.each([false, true])(
  "sample month, roommate transfer as spending: %s",
  (answer) => {
    const summary = monthSummary(facts(answer), { asOf: TODAY });
    const figures = monthFigures(answer);

    test("matches the money rules", () => {
      expect(figures).toMatchObject({
        budgetCents: summary.budgetCents,
        spentCents: summary.spentToDateCents,
        paidCents: summary.recurringPaidCents,
        expectedCents: summary.recurringExpectedCents,
        freeCents: summary.freeToSpendCents,
        paceCents: summary.paceCeilingCents,
      });
      for (const category of summary.categories)
        expect(figures.spentIn(category.categoryId as never)).toBe(
          category.netSpendCents,
        );
      expect(summary.unansweredOutCents).toBe(answer ? 0 : 4500);
    });
  },
);

test("the headline is SPEC section 5's March 10 example", () => {
  expect(monthFigures()).toMatchObject({
    freeCents: 59500,
    spentCents: 30500,
    paceCents: 29032,
  });
});
