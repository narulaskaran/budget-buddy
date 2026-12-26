// What the screen shows between Save and the server's answer. It is replaced
// by the server's figures; until then every part on screen must still agree.
import type { Page } from "./data";

export type Predictable = {
  budgeted: boolean;
  budgetCents: number;
  rolloverInCents: number;
  effectiveCents: number;
  netSpendCents: number;
  expectedCents: number;
  leftCents: number;
  payoffMonths: number | null;
  source: "this-month" | "from-now-on" | null;
  rolloverStartMonth: string | null;
};

export type SaveChange = {
  month: string;
  amountCents?: number;
  scope?: "this-month" | "from-now-on";
  rollover?: { mode: "on" | "off" | "reset"; month: string };
};

export function predict<T extends Predictable>(line: T, save: SaveChange): T {
  // Turning rollover on for a future month carries unspent amounts from the
  // start month onward, which the browser does not have. Don't guess.
  if (
    save.rollover &&
    save.rollover.mode !== "off" &&
    save.rollover.month < save.month
  )
    return line;

  // A month with its own amount keeps it through "from now on".
  const amount =
    save.scope === "from-now-on" && line.source === "this-month"
      ? undefined
      : save.amountCents;
  const budgetCents = amount ?? line.budgetCents;
  // Off and reset drop what was carried; switching on from this month or later
  // carries nothing into this month.
  const rolloverInCents = save.rollover ? 0 : line.rolloverInCents;
  const effectiveCents = budgetCents + rolloverInCents;
  return {
    ...line,
    budgeted: line.budgeted || amount !== undefined,
    budgetCents,
    rolloverInCents,
    effectiveCents,
    leftCents: effectiveCents - line.netSpendCents - line.expectedCents,
    // Depends on later months' budgets, which only the server has.
    payoffMonths: null,
    source: amount !== undefined ? (save.scope ?? line.source) : line.source,
    rolloverStartMonth:
      save.rollover === undefined
        ? line.rolloverStartMonth
        : save.rollover.mode === "off"
          ? null
          : save.rollover.month,
  };
}

const paced = (cents: number, day: number, days: number) =>
  days > 0
    ? Number((BigInt(Math.max(0, cents)) * BigInt(day)) / BigInt(days))
    : 0;

/**
 * Updates the category, its group and the month's summary together, so no two
 * figures on screen contradict each other while the server answers.
 */
export function predictPage(
  page: Page,
  groups: readonly { id: string; categories: readonly { id: string }[] }[],
  id: string,
  save: SaveChange,
): Page {
  const before = page.budgets.items.find((i) => i.categoryId === id);
  if (!before) return page;
  const after = predict(before, save);
  if (after === before) return page;

  const items = page.budgets.items.map((i) =>
    i.categoryId === id ? after : i,
  );
  const groupId = groups.find((g) => g.categories.some((c) => c.id === id))?.id;
  const wasPlanned = before.budgeted || before.rolloverInCents !== 0;
  const isPlanned = after.budgeted || after.rolloverInCents !== 0;
  const budgetedSpentDelta =
    (isPlanned ? after.netSpendCents : 0) -
    (wasPlanned ? before.netSpendCents : 0);
  const limitDelta =
    (isPlanned ? after.effectiveCents : 0) -
    (wasPlanned ? before.effectiveCents : 0);
  const nextGroups = groupId
    ? page.budgets.groups.map((g) =>
        g.groupId === groupId
          ? {
              ...g,
              budgetedSpentCents: g.budgetedSpentCents + budgetedSpentDelta,
              limitCents: g.limitCents + limitDelta,
            }
          : g,
      )
    : page.budgets.groups;

  const mode =
    !page.budgets.budgetingOff && items.some((i) => i.budgeted)
      ? ("budget" as const)
      : ("no-budget" as const);
  const budgetCents =
    mode === "budget"
      ? items.reduce((sum, i) => sum + i.effectiveCents, 0)
      : null;
  const summary = {
    ...page.summary,
    mode,
    budgetCents,
    freeToSpendCents:
      budgetCents === null
        ? null
        : budgetCents -
          page.summary.nonRecurringSpendCents -
          page.summary.billsCents,
    paceCeilingCents:
      budgetCents === null
        ? null
        : paced(
            budgetCents - page.summary.billsCents,
            page.summary.day,
            page.summary.daysInMonth,
          ),
    categories: page.summary.categories.map((c) =>
      c.categoryId === id
        ? {
            ...c,
            budgeted: after.budgeted,
            budgetCents: after.budgetCents,
            rolloverInCents: after.rolloverInCents,
            effectiveCents: after.effectiveCents,
          }
        : c,
    ),
  };

  return {
    ...page,
    budgets: {
      ...page.budgets,
      planned: page.budgets.planned || after.budgeted,
      groups: nextGroups,
      items,
    },
    summary,
  };
}
