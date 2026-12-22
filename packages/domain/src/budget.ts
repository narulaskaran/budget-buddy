// Budgets, rollover, Free to Spend, pace and the no-budget comparison. Every
// figure is for a calendar month, by budget date, over pending and posted lines.
import {
  addMonths,
  dayOfMonth,
  daysInMonth,
  firstDay,
  monthOf,
} from "./dates.ts";
import { excludedCategoryIds, isSpend, ledgerLines } from "./ledger.ts";
import type { LedgerLine } from "./ledger.ts";
import { byId, compare, indexById } from "./order.ts";
import type { Facts } from "./types.ts";

/** -SUM over counted lines; refunds net out. */
export const netSpend = (lines: readonly LedgerLine[]): number =>
  lines.reduce(
    (total, line) => (isSpend(line) ? total - line.amountCents : total),
    0,
  );

const inMonth = (lines: readonly LedgerLine[], month: string): LedgerLine[] =>
  lines.filter((line) => line.budgetDate.startsWith(`${month}-`));

/** The month's override, else the latest baseline, else null (no budget). */
export function budgetFor(
  facts: Pick<Facts, "baselines" | "overrides">,
  categoryId: string,
  month: string,
): number | null {
  const one = <T>(rows: T[]): T | undefined => {
    if (rows.length > 1)
      throw new Error(`Two budgets for ${categoryId} in the same month`);
    return rows[0];
  };
  const override = one(
    facts.overrides.filter(
      (o) => o.categoryId === categoryId && o.month === month,
    ),
  );
  if (override) return override.amountCents;
  const past = facts.baselines.filter(
    (b) => b.categoryId === categoryId && b.fromMonth <= month,
  );
  const latest = past
    .map((b) => b.fromMonth)
    .sort(compare)
    .at(-1);
  return one(past.filter((b) => b.fromMonth === latest))?.amountCents ?? null;
}

export interface CategoryBudget {
  categoryId: string;
  budgeted: boolean;
  budgetCents: number;
  rolloverInCents: number;
  effectiveCents: number;
  netSpendCents: number;
}

/**
 * Effective budget = budget + rollover in, where rollover in is last month's
 * effective budget less its net spend (it can be negative). It is 0 in the
 * start month, and earlier months are never read.
 */
export function categoryBudget(
  facts: Pick<Facts, "baselines" | "overrides" | "rollovers">,
  lines: readonly LedgerLine[],
  categoryId: string,
  month: string,
): CategoryBudget {
  const own = lines.filter((line) => line.categoryId === categoryId);
  const [rollover, extra] = facts.rollovers.filter(
    (r) => r.categoryId === categoryId,
  );
  if (extra) throw new Error(`Two rollover start months for ${categoryId}`);
  let rolloverInCents = 0;
  if (rollover) {
    for (let m = rollover.startMonth; m < month; m = addMonths(m, 1)) {
      rolloverInCents +=
        (budgetFor(facts, categoryId, m) ?? 0) - netSpend(inMonth(own, m));
    }
  }
  const budget = budgetFor(facts, categoryId, month);
  return {
    categoryId,
    budgeted: budget !== null,
    budgetCents: budget ?? 0,
    rolloverInCents,
    effectiveCents: (budget ?? 0) + rolloverInCents,
    netSpendCents: netSpend(inMonth(own, month)),
  };
}

export interface MonthSummary {
  month: string;
  /** D of N: today's day in the current month, N for past months, 0 for future ones. */
  day: number;
  daysInMonth: number;
  mode: "budget" | "no-budget";
  netSpendCents: number;
  /** S: non-recurring net spend. */
  nonRecurringSpendCents: number;
  /** S up to and including today, to compare with the pace line. */
  spentToDateCents: number;
  /** Rp: net spend matched to recurring bills and their credits. */
  recurringPaidCents: number;
  /** Rr: still expected, less expected credits. */
  recurringExpectedCents: number;
  /** B. Null in no-budget mode, as are the next two. */
  budgetCents: number | null;
  freeToSpendCents: number | null;
  paceCeilingCents: number | null;
  /** Net spend in categories with no budget this month, and uncategorised. */
  unbudgetedSpendCents: number;
  /** Every unpaired transfer still unanswered, in any month. Both positive. */
  unansweredOutCents: number;
  unansweredInCents: number;
  categories: CategoryBudget[];
  /** No-budget mode only: average non-recurring spend of the months listed. */
  averageCents: number | null;
  averagePaceCents: number | null;
  averageMonths: string[];
  foreignAccountIds: string[];
}

/** floor(max(0, cents) * day / days): the line never rounds up. */
export const paced = (cents: number, day: number, days: number): number =>
  Math.floor((Math.max(0, cents) * day) / days);

export function monthSummary(
  facts: Facts,
  options: { asOf: string; month?: string },
): MonthSummary {
  const { asOf } = options;
  const currentMonth = monthOf(asOf);
  const month = options.month ?? currentMonth;
  const days = daysInMonth(month);
  const day =
    month === currentMonth ? dayOfMonth(asOf) : month < currentMonth ? days : 0;

  const lines = ledgerLines(facts);
  const spend = inMonth(lines, month).filter(isSpend);
  const net = netSpend(spend);
  const recurringPaid = netSpend(spend.filter((line) => line.recurring));
  const nonRecurring = netSpend(spend.filter((line) => !line.recurring));

  indexById(facts.occurrences, "occurrence");
  const excluded = excludedCategoryIds(facts);
  const present = new Set(lines.map((line) => line.transactionId));
  const previousMonth = addMonths(month, -1);
  let recurringExpected = 0;
  for (const o of byId(facts.occurrences)) {
    const due = monthOf(o.dueDate);
    // A bill from last month that is still unpaid is carried into this one; a
    // late credit is not, since it is money that has not come.
    const carried =
      o.amountCents < 0 && month <= currentMonth && due === previousMonth;
    if (due !== month && !carried) continue;
    if (o.skipped || (o.categoryId !== null && excluded.has(o.categoryId)))
      continue;
    if (
      o.matchedTransactionId !== undefined &&
      present.has(o.matchedTransactionId)
    )
      continue;
    recurringExpected -= o.amountCents;
  }

  const counted = byId(facts.categories).filter((c) => !excluded.has(c.id));
  const categories = counted.map((c) =>
    categoryBudget(facts, lines, c.id, month),
  );
  const mode =
    !facts.budgetingOff && categories.some((c) => c.budgeted)
      ? "budget"
      : "no-budget";
  const budget =
    mode === "budget"
      ? categories.reduce((total, c) => total + c.effectiveCents, 0)
      : null;
  const budgeted = new Set(
    categories.filter((c) => c.budgeted).map((c) => c.categoryId),
  );

  // A month is complete when history starts on or before its 1st.
  const historyStart = lines.map((line) => line.cashDate).sort(compare)[0];
  const averageMonths: string[] = [];
  if (mode === "no-budget" && historyStart !== undefined) {
    for (let back = 1; back <= 3; back += 1) {
      const m = addMonths(month < currentMonth ? month : currentMonth, -back);
      if (firstDay(m) >= historyStart) averageMonths.unshift(m);
    }
  }
  const total = averageMonths.reduce(
    (sum, m) =>
      sum + netSpend(inMonth(lines, m).filter((line) => !line.recurring)),
    0,
  );
  const average = averageMonths.length
    ? Math.floor(total / averageMonths.length)
    : null;

  const unanswered = lines.filter(
    (l) => l.unanswered && !l.excluded && !l.foreign,
  );
  const sumOf = (rows: LedgerLine[]): number =>
    rows.reduce((sum, l) => sum + Math.abs(l.amountCents), 0);

  return {
    month,
    day,
    daysInMonth: days,
    mode,
    netSpendCents: net,
    nonRecurringSpendCents: nonRecurring,
    spentToDateCents: netSpend(
      spend.filter((line) => !line.recurring && line.budgetDate <= asOf),
    ),
    recurringPaidCents: recurringPaid,
    recurringExpectedCents: recurringExpected,
    budgetCents: budget,
    freeToSpendCents:
      budget === null
        ? null
        : budget - nonRecurring - recurringPaid - recurringExpected,
    paceCeilingCents:
      budget === null
        ? null
        : paced(budget - recurringPaid - recurringExpected, day, days),
    unbudgetedSpendCents: netSpend(
      spend.filter((l) => l.categoryId === null || !budgeted.has(l.categoryId)),
    ),
    unansweredOutCents: sumOf(unanswered.filter((l) => l.amountCents < 0)),
    unansweredInCents: sumOf(unanswered.filter((l) => l.amountCents > 0)),
    categories,
    averageCents: average,
    averagePaceCents: average === null ? null : paced(average, day, days),
    averageMonths,
    foreignAccountIds: [
      ...new Set(lines.filter((l) => l.foreign).map((l) => l.accountId)),
    ].sort(compare),
  };
}
