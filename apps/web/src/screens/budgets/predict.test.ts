import { expect, test } from "vitest";
import type { Page } from "./data.ts";
import { predict, predictPage } from "./predict.ts";

const line = {
  categoryId: "groceries",
  budgeted: true,
  budgetCents: 40000,
  rolloverInCents: 7000,
  effectiveCents: 47000,
  netSpendCents: 33000,
  recurringSpentCents: 0,
  expectedCents: 0,
  leftCents: 14000,
  payoffMonths: null,
  source: "from-now-on" as const,
  baselineCents: 40000,
  overrideCents: null,
  nextMonthCents: 40000,
  nextChangeMonth: null,
  rolloverStartMonth: "2026-01",
};

const unbudgeted = {
  categoryId: "bakery",
  budgeted: false,
  budgetCents: 0,
  rolloverInCents: 0,
  effectiveCents: 0,
  netSpendCents: 8000,
  recurringSpentCents: 0,
  expectedCents: 0,
  leftCents: -8000,
  payoffMonths: null,
  source: null,
  baselineCents: null,
  overrideCents: null,
  nextMonthCents: null,
  nextChangeMonth: null,
  rolloverStartMonth: null,
};

const groups = [
  {
    id: "food",
    categories: [{ id: "groceries" }, { id: "bakery" }],
  },
] as const;

const samplePage = (): Page => ({
  budgets: {
    month: "2026-03",
    budgetingOff: false,
    planned: true,
    uncategorizedSpendCents: 0,
    groups: [
      {
        groupId: "food",
        spentCents: 41000,
        budgetedSpentCents: 33000,
        limitCents: 47000,
      },
    ],
    items: [line, unbudgeted],
  },
  summary: {
    month: "2026-03",
    day: 10,
    daysInMonth: 31,
    daysLeft: 22,
    mode: "budget",
    netSpendCents: 41000,
    nonRecurringSpendCents: 41000,
    spentToDateCents: 41000,
    recurringPaidCents: 0,
    recurringExpectedCents: 10000,
    expectedBackCents: 0,
    earlierSpendCents: 0,
    billsCents: 10000,
    budgetCents: 47000,
    freeToSpendCents: -4000,
    paceCeilingCents: 11935,
    unbudgetedSpendCents: 8000,
    unansweredOutCents: 0,
    unansweredInCents: 0,
    categories: [
      {
        categoryId: "groceries",
        budgeted: true,
        budgetCents: 40000,
        rolloverInCents: 7000,
        effectiveCents: 47000,
        netSpendCents: 33000,
        recurringSpentCents: 0,
        expectedCents: 0,
      },
      {
        categoryId: "bakery",
        budgeted: false,
        budgetCents: 0,
        rolloverInCents: 0,
        effectiveCents: 0,
        netSpendCents: 8000,
        recurringSpentCents: 0,
        expectedCents: 0,
      },
    ],
    averageCents: null,
    averagePaceCents: null,
    averageMonths: [],
    foreignAccountIds: [],
  },
  suggestions: { month: "2026-03", months: [], applied: false, items: [] },
});

test("the amount, the total and what is left change together", () => {
  expect(predict(line, { month: "2026-03", amountCents: 20000 })).toMatchObject(
    {
      budgetCents: 20000,
      effectiveCents: 27000,
      leftCents: -6000,
    },
  );
  for (const mode of ["off", "reset"] as const)
    expect(
      predict(line, { month: "2026-03", rollover: { mode, month: "2026-03" } }),
    ).toMatchObject({
      rolloverInCents: 0,
      effectiveCents: 40000,
      leftCents: 7000,
    });
  expect(
    predict(line, {
      month: "2026-03",
      rollover: { mode: "off", month: "2026-03" },
    }).rolloverStartMonth,
  ).toBeNull();
});

test("a month with its own amount keeps it through from now on", () => {
  const own = { ...line, source: "this-month" as const };
  expect(
    predict(own, {
      month: "2026-03",
      amountCents: 100,
      scope: "from-now-on",
    }),
  ).toMatchObject({ budgetCents: 40000, leftCents: 14000 });
});

test("turning rollover on in a future month does not guess the carry", () => {
  const future = { ...line, rolloverInCents: 0, effectiveCents: 40000 };
  expect(
    predict(future, {
      month: "2026-04",
      amountCents: 50000,
      scope: "this-month",
      rollover: { mode: "on", month: "2026-03" },
    }),
  ).toBe(future);

  const page = samplePage();
  expect(
    predictPage(page, groups, "groceries", {
      month: "2026-04",
      amountCents: 50000,
      scope: "this-month",
      rollover: { mode: "on", month: "2026-03" },
    }),
  ).toBe(page);

  // Turning rollover on from this month or later carries nothing into it.
  expect(
    predict(future, {
      month: "2026-03",
      rollover: { mode: "on", month: "2026-03" },
    }),
  ).toMatchObject({ rolloverInCents: 0, rolloverStartMonth: "2026-03" });
});

test("predictPage updates the group limit, budgeted spend and Free to Spend together", () => {
  const lowered = predictPage(samplePage(), groups, "groceries", {
    month: "2026-03",
    amountCents: 20000,
    scope: "this-month",
  });
  expect(lowered.budgets.items[0]).toMatchObject({
    effectiveCents: 27000,
    leftCents: -6000,
  });
  expect(lowered.budgets.groups[0]).toMatchObject({
    budgetedSpentCents: 33000,
    limitCents: 27000,
  });
  expect(lowered.summary).toMatchObject({
    budgetCents: 27000,
    freeToSpendCents: -24000,
  });

  // Giving an unbudgeted category a budget adds both its limit and its spend to the group.
  const added = predictPage(samplePage(), groups, "bakery", {
    month: "2026-03",
    amountCents: 15000,
    scope: "from-now-on",
  });
  expect(added.budgets.groups[0]).toMatchObject({
    budgetedSpentCents: 41000,
    limitCents: 62000,
  });
  expect(added.summary).toMatchObject({
    budgetCents: 62000,
    freeToSpendCents: 11000,
  });
});
