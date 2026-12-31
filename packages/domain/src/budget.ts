// Budgets, rollover, Free to Spend, pace and the no-budget comparison. Every
// figure is for a calendar month, by budget date, over posted lines.
import {
  addMonths,
  dayOfMonth,
  daysInMonth,
  firstDay,
  monthOf,
} from "./dates.ts";
import {
  buildLines,
  CURRENCY,
  excludedCategoryIds,
  isSpend,
} from "./ledger.ts";
import type { LedgerLine } from "./ledger.ts";
import { total } from "./money.ts";
import { byId, compare } from "./order.ts";
import type { Facts, Occurrence } from "./types.ts";
import { activeTransactions, typeRows } from "./typing.ts";
import { checkFacts } from "./validate.ts";

/** -SUM over counted lines; refunds net out. */
export const netSpend = (lines: readonly LedgerLine[]): number =>
  total(lines.filter(isSpend).map((line) => -line.amountCents));

const inMonth = (lines: readonly LedgerLine[], month: string): LedgerLine[] =>
  lines.filter((line) => line.budgetDate.startsWith(`${month}-`));

/** The month's override, else the latest baseline, else null (no budget). */
export function budgetFor(
  facts: Pick<Facts, "baselines" | "overrides">,
  categoryId: string,
  month: string,
): number | null {
  const override = facts.overrides.find(
    (o) => o.categoryId === categoryId && o.month === month,
  );
  if (override) return override.amountCents;
  const past = facts.baselines.filter(
    (b) => b.categoryId === categoryId && b.fromMonth <= month,
  );
  const latest = past.sort((a, b) => compare(a.fromMonth, b.fromMonth)).at(-1);
  return latest?.amountCents ?? null;
}

/** Ten years: past this, or with no budget to come, there is no answer. */
const PAYOFF_LIMIT = 120;

/**
 * How many whole months of budget, from next month on and with nothing else
 * spent, bring an overspent category back to 0. Null when it is not overspent,
 * does not roll over, or would take too long to say.
 */
export function payoffMonths(
  facts: Pick<Facts, "baselines" | "overrides" | "rollovers">,
  categoryId: string,
  month: string,
  leftCents: number,
): number | null {
  const start = facts.rollovers.find(
    (r) => r.categoryId === categoryId,
  )?.startMonth;
  if (leftCents >= 0 || start === undefined || start > month) return null;
  const own = {
    baselines: facts.baselines.filter((b) => b.categoryId === categoryId),
    overrides: facts.overrides.filter((o) => o.categoryId === categoryId),
  };
  let left = leftCents;
  for (let n = 1; n <= PAYOFF_LIMIT; n += 1) {
    left = total([left, budgetFor(own, categoryId, addMonths(month, n)) ?? 0]);
    if (left >= 0) return n;
  }
  return null;
}

export interface CategoryBudget {
  categoryId: string;
  budgeted: boolean;
  budgetCents: number;
  rolloverInCents: number;
  effectiveCents: number;
  netSpendCents: number;
  /** The part of it matched to recurring bills and their credits. */
  recurringSpentCents: number;
  /**
   * Bills still to come less paybacks still expected: below 0 when more is on
   * its way back than out. 0 once the month is over.
   */
  expectedCents: number;
}

/**
 * What is still expected, by category. One without a category of its own goes
 * where its bill's latest charge went.
 */
export function expectedByCategory(
  open: readonly Occurrence[],
  chargeCategory: (recurringId: string) => string | null,
): Map<string, number> {
  const sums = new Map<string, number>();
  for (const o of open) {
    const id = o.categoryId ?? chargeCategory(o.recurringId);
    if (id !== null) sums.set(id, total([sums.get(id) ?? 0, -o.amountCents]));
  }
  return sums;
}

/**
 * Effective budget = budget + rollover in, where rollover in is last month's
 * effective budget less its net spend (it can be negative). It is 0 in the
 * start month, and earlier months are never read, nor those before the start
 * date.
 */
export function categoryBudget(
  facts: Pick<Facts, "baselines" | "overrides" | "rollovers" | "startDate">,
  lines: readonly LedgerLine[],
  categoryId: string,
  month: string,
  expectedCents = 0,
): CategoryBudget {
  const own = lines.filter((line) => line.categoryId === categoryId);
  const rollover = facts.rollovers.find((r) => r.categoryId === categoryId);
  let rolloverInCents = 0;
  if (rollover) {
    // Months before the start date have no lines, so their budgets would look
    // like money nobody spent.
    const first = facts.startDate ? monthOf(facts.startDate) : "";
    const from = first > rollover.startMonth ? first : rollover.startMonth;
    for (let m = from; m < month; m = addMonths(m, 1)) {
      rolloverInCents = total([
        rolloverInCents,
        budgetFor(facts, categoryId, m) ?? 0,
        -netSpend(inMonth(own, m)),
      ]);
    }
  }
  const budget = budgetFor(facts, categoryId, month);
  const spent = inMonth(own, month);
  return {
    categoryId,
    budgeted: budget !== null,
    budgetCents: budget ?? 0,
    rolloverInCents,
    effectiveCents: total([budget ?? 0, rolloverInCents]),
    netSpendCents: netSpend(spent),
    recurringSpentCents: netSpend(spent.filter((line) => line.recurring)),
    expectedCents,
  };
}

/** Money still on its way back. A share left out only lowers its bill. */
export const expectedBack = (open: readonly Occurrence[]): number =>
  total(
    open
      .filter((o) => o.amountCents > 0 && !o.leftOut)
      .map((o) => o.amountCents),
  );

export interface MonthSummary {
  month: string;
  /** D of N: today's day in the current month, N for past months, 0 for future ones. */
  day: number;
  daysInMonth: number;
  /** Days still to spend in, today included; 0 once the month is over. */
  daysLeft: number;
  mode: "budget" | "no-budget";
  netSpendCents: number;
  /** S: non-recurring net spend. */
  nonRecurringSpendCents: number;
  /** Net spend (S in budget mode) through today, to compare with the pace line. */
  spentToDateCents: number;
  /** Rp: net spend matched to recurring bills and their credits. */
  recurringPaidCents: number;
  /** Rr: still expected, less expected credits. */
  recurringExpectedCents: number;
  /** The paybacks in Rr, positive. Rr plus this is the bills still to come. */
  expectedBackCents: number;
  /** Rp + Rr: with S, what comes out of B to leave what is free. */
  billsCents: number;
  /** B. Null in no-budget mode, as are the next two. */
  budgetCents: number | null;
  freeToSpendCents: number | null;
  paceCeilingCents: number | null;
  /** Net spend in categories with no budget this month, and uncategorized. */
  unbudgetedSpendCents: number;
  /** Every unpaired transfer still unanswered, in any month. Both positive. */
  unansweredOutCents: number;
  unansweredInCents: number;
  categories: CategoryBudget[];
  /** No-budget mode only: average net spend of the months listed. */
  averageCents: number | null;
  averagePaceCents: number | null;
  averageMonths: string[];
  foreignAccountIds: string[];
}

/**
 * floor(max(0, cents) * day / days): the line never rounds up. BigInt, because
 * the product can leave the safe integer range.
 */
export const paced = (cents: number, day: number, days: number): number =>
  Number((BigInt(Math.max(0, cents)) * BigInt(day)) / BigInt(days));

export const daysLeft = (month: string, asOf: string): number => {
  const current = monthOf(asOf);
  if (month < current) return 0;
  return daysInMonth(month) - (month === current ? dayOfMonth(asOf) - 1 : 0);
};

/**
 * The first day of whole months: where the bank history starts, given the date
 * of its first transaction, or the owner's start date if that is later.
 */
export function completeFrom(
  facts: Pick<Facts, "historyStartDate" | "startDate">,
  first: string | undefined,
): string | undefined {
  const history = facts.historyStartDate ?? first;
  return history && facts.startDate && facts.startDate > history
    ? facts.startDate
    : history;
}

export function comparisonMonths(
  month: string,
  currentMonth: string,
  historyStart: string | undefined,
  window = 6,
) {
  if (![3, 6, 12].includes(window))
    throw new Error("Choose 3, 6 or 12 months.");
  const averageMonths: string[] = [];
  if (historyStart !== undefined) {
    for (let back = 1; back <= window; back += 1) {
      const m = addMonths(month < currentMonth ? month : currentMonth, -back);
      if (firstDay(m) >= historyStart) averageMonths.unshift(m);
    }
  }
  return averageMonths;
}

export function monthSummary(
  facts: Facts,
  options: { asOf: string; month?: string },
): MonthSummary {
  checkFacts(facts);
  const { asOf } = options;
  const currentMonth = monthOf(asOf);
  const month = options.month ?? currentMonth;
  const days = daysInMonth(month);
  const day =
    month === currentMonth ? dayOfMonth(asOf) : month < currentMonth ? days : 0;

  const active = activeTransactions(facts.transactions);
  const typings = typeRows(facts, active);
  const lines = buildLines(facts, active, typings);
  const spend = inMonth(lines, month).filter(isSpend);
  const net = netSpend(spend);
  const recurringPaid = netSpend(spend.filter((line) => line.recurring));
  const nonRecurring = netSpend(spend.filter((line) => !line.recurring));

  const excluded = excludedCategoryIds(facts);
  // A bill paid before the start date is still paid.
  const present = new Set(active.filter((t) => !t.pending).map((t) => t.id));
  const previousMonth = addMonths(month, -1);
  const expected: Occurrence[] = [];
  for (const o of byId(facts.occurrences)) {
    const due = monthOf(o.dueDate);
    // A bill from last month that is still unpaid is carried into this one; a
    // late credit is not, since it is money that has not come.
    const carried =
      o.amountCents < 0 && month <= currentMonth && due === previousMonth;
    if (due !== month && !carried) continue;
    if (o.income || o.skipped) continue;
    if (o.categoryId !== null && excluded.has(o.categoryId)) continue;
    if (
      o.matchedTransactionId !== undefined &&
      present.has(o.matchedTransactionId)
    )
      continue;
    expected.push(o);
  }
  const recurringExpected = total(expected.map((o) => -o.amountCents));

  const counted = byId(facts.categories).filter((c) => !excluded.has(c.id));
  const byTransaction = new Map(active.map((t) => [t.id, t]));
  const chargeCategory = (recurringId: string) =>
    facts.occurrences
      .filter((o) => o.recurringId === recurringId)
      .flatMap((o) => byTransaction.get(o.matchedTransactionId ?? "") ?? [])
      .filter((t) => t.categoryId !== null)
      .sort((a, b) => compare(a.date, b.date))
      .at(-1)?.categoryId ?? null;
  // A month that is over is what was spent in it.
  const coming = expectedByCategory(
    month < currentMonth ? [] : expected,
    chargeCategory,
  );
  const categories = counted.map((c) =>
    categoryBudget(facts, lines, c.id, month, coming.get(c.id)),
  );
  const mode =
    !facts.budgetingOff && categories.some((c) => c.budgeted)
      ? "budget"
      : "no-budget";
  const budget =
    mode === "budget" ? total(categories.map((c) => c.effectiveCents)) : null;
  const budgeted = new Set(
    categories.filter((c) => c.budgeted).map((c) => c.categoryId),
  );

  // A month is complete when the bank history covers its 1st.
  const historyStart = completeFrom(
    facts,
    active.reduce<string | undefined>(
      (first, t) => (first && first <= t.date ? first : t.date),
      undefined,
    ),
  );
  const averageMonths =
    mode === "budget"
      ? []
      : comparisonMonths(
          month,
          currentMonth,
          historyStart,
          facts.averageWindow,
        );
  const compared = total(averageMonths.map((m) => netSpend(inMonth(lines, m))));
  const count = averageMonths.length;
  const average = count ? Math.floor(compared / count) : null;

  // Once per transaction, at its bank amount. Excluding the transaction itself
  // is an answer; excluding a part or a category is not.
  const usd = new Set(
    facts.accounts.filter((a) => a.currency === CURRENCY).map((a) => a.id),
  );
  const unanswered = active
    .filter(
      (t) =>
        typings.get(t.id)?.reason === "unpaired-transfer" &&
        !t.excluded &&
        !(facts.startDate && t.date < facts.startDate) &&
        usd.has(t.accountId),
    )
    .map((t) => t.amountCents);

  return {
    month,
    day,
    daysInMonth: days,
    daysLeft: daysLeft(month, asOf),
    mode,
    netSpendCents: net,
    nonRecurringSpendCents: nonRecurring,
    spentToDateCents: netSpend(
      spend.filter(
        (line) =>
          (mode === "no-budget" || !line.recurring) && line.budgetDate <= asOf,
      ),
    ),
    recurringPaidCents: recurringPaid,
    recurringExpectedCents: recurringExpected,
    expectedBackCents: expectedBack(expected),
    billsCents: total([recurringPaid, recurringExpected]),
    budgetCents: budget,
    freeToSpendCents:
      budget === null
        ? null
        : total([budget, -nonRecurring, -recurringPaid, -recurringExpected]),
    paceCeilingCents:
      budget === null
        ? null
        : paced(total([budget, -recurringPaid, -recurringExpected]), day, days),
    unbudgetedSpendCents: netSpend(
      spend.filter((l) => l.categoryId === null || !budgeted.has(l.categoryId)),
    ),
    unansweredOutCents: total(unanswered.filter((c) => c < 0).map((c) => -c)),
    unansweredInCents: total(unanswered.filter((c) => c > 0)),
    categories,
    averageCents: average,
    // From the total, not the rounded average, so it is rounded only once.
    averagePaceCents: count ? paced(compared, day, count * days) : null,
    averageMonths,
    foreignAccountIds: [
      ...new Set(lines.filter((l) => l.foreign).map((l) => l.accountId)),
    ].sort(compare),
  };
}
