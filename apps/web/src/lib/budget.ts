// How a budget bar reads. The money rules themselves live in packages/domain;
// this only turns its figures into what a person sees.

export type BudgetStatus =
  "over" | "used" | "near" | "fast" | "ok" | "unbudgeted";

export interface BudgetNumbers {
  spentCents: number;
  /** The part of it that was bills. They come once, so they have no pace. */
  billsPaidCents?: number;
  /** Bills still to come less paybacks still expected. */
  expectedCents?: number;
  /** This month's budget before rollover; null when none is set. */
  budgetCents: number | null;
  /** Carried in from last month; negative when last month overspent. */
  rolloverCents?: number;
  /** The server's own figure; without it, worked out from the two above. */
  leftCents?: number;
  /** Months of budget it takes to pay back what rolls over. */
  payoffMonths?: number | null;
  /** Today's day of the month and its length, to tell whether it runs ahead. */
  day: number;
  daysInMonth: number;
}

/** Within a twentieth of the month's allowance, a gap is only "a touch". */
export const isTouch = (gapCents: number, allowanceCents: number | null) =>
  Math.abs(gapCents) * 20 <= (allowanceCents ?? 0);

export function budgetStatus(n: BudgetNumbers) {
  const effective =
    n.budgetCents === null ? null : n.budgetCents + (n.rolloverCents ?? 0);
  if (effective === null)
    return {
      status: "unbudgeted" as const,
      effective,
      left: null,
      spent: n.spentCents,
    };
  const expected = n.expectedCents ?? 0;
  const left = n.leftCents ?? effective - n.spentCents - expected;
  // Spent for good: a payback on its way is not counted against you.
  const spent = n.spentCents + Math.min(0, expected);
  // Pace is for what is left to choose, as on Overview: bills come off both.
  const paid = n.billsPaidCents ?? 0;
  const chosen = n.spentCents - paid;
  const room = Math.max(0, effective - paid - expected);
  const status: BudgetStatus =
    left < 0
      ? "over"
      : left === 0 && effective > 0
        ? "used"
        : chosen > 0 && spent * 100 >= effective * 85
          ? "near"
          : chosen > 0 && chosen * n.daysInMonth > room * n.day
            ? "fast"
            : "ok";
  return { status, effective, left, spent };
}
