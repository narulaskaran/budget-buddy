// Scheduled charges: a charge somebody knows is coming, with its amount and the
// day the bank will take it. Money is integer cents, outflow negative. Nothing
// here reads a clock or a database.
import { daysBetween } from "./dates.ts";
import { compare } from "./order.ts";

/** A bank may show a charge a few days before its date... */
export const SCHEDULED_EARLY_DAYS = 5;
/** ...or after it. Past this, only a person's say-so matches. */
export const SCHEDULED_LATE_DAYS = 14;
/** How long after its date a charge may still be on its way. */
export const SCHEDULED_GRACE_DAYS = 3;
/** The window of "might be it": offered, never matched by itself. */
export const SCHEDULED_SUGGEST_EARLY_DAYS = 7;
export const SCHEDULED_SUGGEST_LATE_DAYS = 45;
/** A debit may differ a little from what was announced. */
export const SCHEDULED_SLACK_CENTS = 100;
export const SCHEDULED_SLACK_RATIO = 0.03;

export type ScheduledStatus = "expected" | "matched" | "skipped";
/**
 * Where a charge stands: `expected` until a day after its date plus the grace,
 * then `missed`. `cancelled` is a charge that was taken back.
 */
export type ScheduledState = "expected" | "missed" | "matched" | "cancelled";

export function scheduledState(options: {
  dueDate: string;
  today: string;
  status: ScheduledStatus;
  matched: boolean;
}): ScheduledState {
  if (options.status === "skipped") return "cancelled";
  if (options.matched) return "matched";
  return daysBetween(options.dueDate, options.today) > SCHEDULED_GRACE_DAYS
    ? "missed"
    : "expected";
}

export interface ScheduledCharge {
  id: string;
  merchant: string;
  /** Negative. */
  amountCents: number;
  dueDate: string;
  accountId: string | null;
}

export interface ScheduledCandidate {
  id: string;
  accountId: string;
  date: string;
  amountCents: number;
  merchant: string;
  /** The bank's own words, which may name the merchant better. */
  description?: string;
}

const squash = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * Whether two names can be one merchant: the same once case and punctuation go,
 * or one inside the other ("coned" in "CON EDISON CO OF NY"). Short names must
 * be equal, so that "ee" is not in everything.
 */
export function merchantsAlike(a: string, b: string): boolean {
  const x = squash(a);
  const y = squash(b);
  if (x === y) return x.length > 0;
  return Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x));
}

function sameMerchant(charge: ScheduledCharge, t: ScheduledCandidate): boolean {
  return (
    merchantsAlike(charge.merchant, t.merchant) ||
    (t.description !== undefined &&
      merchantsAlike(charge.merchant, t.description))
  );
}

/** Whether the debit is the announced amount, give or take a little. */
export function amountFits(expectedCents: number, actualCents: number) {
  const slack = Math.max(
    SCHEDULED_SLACK_CENTS,
    Math.floor(Math.abs(expectedCents) * SCHEDULED_SLACK_RATIO),
  );
  return Math.abs(actualCents - expectedCents) <= slack;
}

function inWindow(due: string, date: string, early: number, late: number) {
  const days = daysBetween(due, date);
  return days >= -early && days <= late;
}

/**
 * Pairs charges with transactions, closest amount first, then closest date,
 * then ids, using each charge and transaction once. A transaction qualifies by
 * the same merchant, the announced amount and a date near the charge's.
 */
export function matchScheduled(
  charges: readonly ScheduledCharge[],
  transactions: readonly ScheduledCandidate[],
): { chargeId: string; transactionId: string }[] {
  const pairs: {
    chargeId: string;
    transactionId: string;
    amount: number;
    days: number;
  }[] = [];
  for (const charge of charges)
    for (const t of transactions) {
      if (t.amountCents >= 0) continue;
      if (charge.accountId && charge.accountId !== t.accountId) continue;
      if (
        !inWindow(
          charge.dueDate,
          t.date,
          SCHEDULED_EARLY_DAYS,
          SCHEDULED_LATE_DAYS,
        )
      )
        continue;
      if (!amountFits(charge.amountCents, t.amountCents)) continue;
      if (!sameMerchant(charge, t)) continue;
      pairs.push({
        chargeId: charge.id,
        transactionId: t.id,
        amount: Math.abs(t.amountCents - charge.amountCents),
        days: Math.abs(daysBetween(charge.dueDate, t.date)),
      });
    }
  pairs.sort(
    (a, b) =>
      a.amount - b.amount ||
      a.days - b.days ||
      compare(a.chargeId, b.chargeId) ||
      compare(a.transactionId, b.transactionId),
  );
  const usedCharges = new Set<string>();
  const usedTransactions = new Set<string>();
  const taken: { chargeId: string; transactionId: string }[] = [];
  for (const p of pairs) {
    if (usedCharges.has(p.chargeId) || usedTransactions.has(p.transactionId))
      continue;
    usedCharges.add(p.chargeId);
    usedTransactions.add(p.transactionId);
    taken.push({ chargeId: p.chargeId, transactionId: p.transactionId });
  }
  return taken;
}

export type PossibleMatch = {
  transactionId: string;
  /** What makes it a candidate. */
  why: "same-amount" | "same-merchant" | "both";
};

/**
 * Transactions that might be a charge's, for a person to decide on: the same
 * amount to the cent, or the same merchant at another amount, in a wider window
 * than matching uses. Best first, at most `limit`.
 */
export function possibleMatches(
  charge: ScheduledCharge,
  transactions: readonly ScheduledCandidate[],
  limit = 5,
): PossibleMatch[] {
  const found: (PossibleMatch & { days: number; amount: number })[] = [];
  for (const t of transactions) {
    if (t.amountCents >= 0) continue;
    if (charge.accountId && charge.accountId !== t.accountId) continue;
    if (
      !inWindow(
        charge.dueDate,
        t.date,
        SCHEDULED_SUGGEST_EARLY_DAYS,
        SCHEDULED_SUGGEST_LATE_DAYS,
      )
    )
      continue;
    const sameAmount = t.amountCents === charge.amountCents;
    const sameName = sameMerchant(charge, t);
    if (!sameAmount && !sameName) continue;
    found.push({
      transactionId: t.id,
      why:
        sameAmount && sameName
          ? "both"
          : sameAmount
            ? "same-amount"
            : "same-merchant",
      days: Math.abs(daysBetween(charge.dueDate, t.date)),
      amount: Math.abs(t.amountCents - charge.amountCents),
    });
  }
  const order: PossibleMatch["why"][] = [
    "both",
    "same-amount",
    "same-merchant",
  ];
  return found
    .sort(
      (a, b) =>
        order.indexOf(a.why) - order.indexOf(b.why) ||
        a.amount - b.amount ||
        a.days - b.days ||
        compare(a.transactionId, b.transactionId),
    )
    .slice(0, limit)
    .map(({ transactionId, why }) => ({ transactionId, why }));
}

/**
 * The occurrences of bills that scheduled charges stand in for. A charge that
 * is "the bill's" replaces the bill's estimate for the same cycle: the bill's
 * unpaid occurrence nearest its date, if it is within `reach` days. Each
 * occurrence is replaced by at most one charge, earlier charges choosing first.
 */
export function coveredOccurrences(
  charges: readonly {
    id: string;
    dueDate: string;
    recurringId: string;
    reach: number;
  }[],
  occurrences: readonly { id: string; recurringId: string; dueDate: string }[],
): Set<string> {
  const covered = new Set<string>();
  const sorted = [...charges].sort(
    (a, b) => compare(a.dueDate, b.dueDate) || compare(a.id, b.id),
  );
  for (const charge of sorted) {
    const [best] = occurrences
      .filter((o) => o.recurringId === charge.recurringId && !covered.has(o.id))
      .map((o) => ({
        id: o.id,
        days: Math.abs(daysBetween(charge.dueDate, o.dueDate)),
      }))
      .filter((o) => o.days <= charge.reach)
      .sort((a, b) => a.days - b.days || compare(a.id, b.id));
    if (best) covered.add(best.id);
  }
  return covered;
}
