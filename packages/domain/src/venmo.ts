// Which bank line a Venmo payment is, and what a transfer to the bank is made
// of. Money in the Venmo balance never reaches the bank by itself.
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

/** Whether the bank could be showing this payment as this line. */
export function couldBe(
  p: Pick<VenmoPayment, "kind" | "amountCents" | "from" | "date">,
  line: Omit<VenmoLine, "id">,
): boolean {
  return (
    atBank(p) === line.amountCents &&
    // The bank's day can be the one before, across time zones.
    line.date >= addDays(p.date, -1) &&
    line.date <= addDays(p.date, POSTS_WITHIN_DAYS)
  );
}

/**
 * Each line with the one payment it can be. Every Venmo line comes from some
 * payment, so a line only one payment fits settles that payment, which may
 * settle others. Lines that several still fit are returned to be asked about.
 */
export function matchVenmo(
  payments: readonly VenmoPayment[],
  lines: readonly VenmoLine[],
): { matched: Map<string, string>; unsure: Map<string, string[]> } {
  const byAmount = new Map<number, VenmoPayment[]>();
  for (const p of payments) {
    const cents = atBank(p);
    if (cents === null) continue;
    const list = byAmount.get(cents);
    if (list) list.push(p);
    else byAmount.set(cents, [p]);
  }
  const open = new Map<string, Set<string>>();
  for (const line of lines) {
    const fits = (byAmount.get(line.amountCents) ?? []).filter((p) =>
      couldBe(p, line),
    );
    if (fits.length) open.set(line.id, new Set(fits.map((p) => p.id)));
  }
  const matched = new Map<string, string>();
  for (;;) {
    const claims = new Map<string, string[]>();
    for (const [line, fits] of open) {
      if (fits.size !== 1) continue;
      const [only] = fits;
      claims.set(only!, [...(claims.get(only!) ?? []), line]);
    }
    const settled = [...claims].filter(([, by]) => by.length === 1);
    if (!settled.length) break;
    for (const [payment, [line]] of settled) {
      matched.set(line!, payment);
      open.delete(line!);
      for (const [other, fits] of open)
        if (fits.delete(payment) && !fits.size) open.delete(other);
    }
  }
  return {
    matched,
    unsure: new Map([...open].map(([line, fits]) => [line, [...fits]])),
  };
}

/**
 * What came into the balance since the last transfer to the bank, and what was
 * spent from it. `exact` when that is the whole of this transfer, so that it
 * can be split by it; otherwise something was left behind or isn't known.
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
