// Which bank line a Venmo payment is, and what a transfer to the bank is made
// of. Money in the Venmo balance never reaches the bank by itself.
import { compare } from "./order.ts";
import { addDays } from "./recurring.ts";

export interface VenmoPayment {
  id: string;
  kind: "paid" | "received" | "cash-out";
  amountCents: number;
  /** When the email came: a moment, so that a day's payments keep their order. */
  at: string;
  /** The same moment as a day where the user lives. */
  date: string;
  from: "bank" | "balance";
}
/** A line at the bank that names Venmo. Money out is negative. */
export interface VenmoLine {
  id: string;
  date: string;
  amountCents: number;
}

/** Banks post a few business days later, and a long weekend adds to that. */
const POSTS_WITHIN_DAYS = 7;

/** What the bank shows for it, or null when the bank never sees it. */
const atBank = (p: Pick<VenmoPayment, "kind" | "amountCents" | "from">) =>
  p.kind === "cash-out"
    ? p.amountCents
    : p.kind === "paid" && p.from === "bank"
      ? -p.amountCents
      : null;

const lastDay = (p: Pick<VenmoPayment, "date">) =>
  addDays(p.date, POSTS_WITHIN_DAYS);

/** Whether the bank could be showing this payment as this line. */
export function couldBe(
  p: Pick<VenmoPayment, "kind" | "amountCents" | "from" | "date">,
  line: Omit<VenmoLine, "id">,
): boolean {
  return (
    atBank(p) === line.amountCents &&
    // The bank's day can be the one before, across time zones.
    line.date >= addDays(p.date, -1) &&
    line.date <= lastDay(p)
  );
}

/**
 * Each line with a payment it can be. Equal amounts are handed out in order of
 * day, which matches as many lines as can be: every payment has the same number
 * of days to show. Which of two equal ones a line gets changes only its name,
 * since the payments count by themselves. `held` is what was matched before, and
 * stays unless that would leave a line without a payment it could have.
 */
export function matchVenmo(
  payments: readonly VenmoPayment[],
  lines: readonly VenmoLine[],
  held: ReadonlyMap<string, string> = new Map(),
): Map<string, string> {
  const byId = new Map(payments.map((p) => [p.id, p]));
  const kept = new Map<string, string>();
  for (const line of lines) {
    const payment = byId.get(held.get(line.id) ?? "");
    if (payment && couldBe(payment, line)) kept.set(line.id, payment.id);
  }
  const taken = new Set(kept.values());
  const steady = new Map([
    ...kept,
    ...inOrder(
      payments.filter((p) => !taken.has(p.id)),
      lines.filter((line) => !kept.has(line.id)),
    ),
  ]);
  const most = inOrder(payments, lines);
  return most.size > steady.size ? most : steady;
}

function inOrder(
  payments: readonly VenmoPayment[],
  lines: readonly VenmoLine[],
): Map<string, string> {
  const queues = new Map<number, VenmoPayment[]>();
  for (const p of [...payments].sort(
    (a, b) =>
      compare(a.date, b.date) || compare(a.at, b.at) || compare(a.id, b.id),
  )) {
    const cents = atBank(p);
    if (cents === null) continue;
    const queue = queues.get(cents);
    if (queue) queue.push(p);
    else queues.set(cents, [p]);
  }
  const next = new Map<number, number>();
  const matched = new Map<string, string>();
  for (const line of [...lines].sort(
    (a, b) => compare(a.date, b.date) || compare(a.id, b.id),
  )) {
    const queue = queues.get(line.amountCents) ?? [];
    let at = next.get(line.amountCents) ?? 0;
    // Too old for this line, and so for every later one.
    while (at < queue.length && line.date > lastDay(queue[at]!)) at++;
    if (at < queue.length && couldBe(queue[at]!, line))
      matched.set(line.id, queue[at++]!.id);
    next.set(line.amountCents, at);
  }
  return matched;
}

/**
 * What is in the balance, as far as the emails tell. `known` is a balance the
 * user gave, at the end of its day. Without one, what was there before the first
 * email is taken to be the least that never leaves the balance below zero.
 */
export function venmoBalance(
  payments: readonly VenmoPayment[],
  known?: { date: string; balanceCents: number },
): number {
  let [balance, lowest] = [0, 0];
  for (const p of [...payments].sort((a, b) => compare(a.at, b.at))) {
    if (known && p.date <= known.date) continue;
    if (p.kind === "received") balance += p.amountCents;
    else if (p.kind === "cash-out" || p.from === "balance")
      balance -= p.amountCents;
    lowest = Math.min(lowest, balance);
  }
  return known ? known.balanceCents + balance : balance - lowest;
}

/**
 * What came into the balance since the last transfer to the bank, and what was
 * spent from it. `exact` when that is the whole of this transfer; otherwise
 * something was left behind or isn't known.
 */
export function madeOf(
  transfer: VenmoPayment,
  payments: readonly VenmoPayment[],
): { received: string[]; spent: string[]; exact: boolean } {
  const before = payments
    .filter((p) => p.at < transfer.at)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const last = before.findLastIndex((p) => p.kind === "cash-out");
  const since = before.slice(last + 1);
  const received = since.filter((p) => p.kind === "received");
  const spent = since.filter((p) => p.kind === "paid" && p.from === "balance");
  const sum = (list: VenmoPayment[]) =>
    list.reduce((all, p) => all + p.amountCents, 0);
  return {
    received: received.map((p) => p.id),
    spent: spent.map((p) => p.id),
    exact:
      received.length > 0 &&
      sum(received) - sum(spent) === transfer.amountCents,
  };
}
