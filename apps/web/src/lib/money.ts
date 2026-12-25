// How money is written. DESIGN_SYSTEM.md section 6 is the rule; this is it in code.
// Amounts are integer cents. Negative is money out.

export type MoneyKind = "flow" | "balance" | "delta";
/** `always` for rows and tables; `auto` drops `.00` in headline figures. */
export type CentsDisplay = "always" | "auto";

export const MINUS = "\u2212";
export const UNKNOWN = "\u2014";

const grouped = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export interface MoneyParts {
  sign: "" | "+" | typeof MINUS;
  /** Grouped whole dollars, without the symbol. */
  dollars: string;
  /** Two digits, or "" when `auto` dropped a zero. */
  fraction: string;
}

export function moneyParts(
  cents: number,
  kind: MoneyKind = "balance",
  display: CentsDisplay = "always",
): MoneyParts {
  if (!Number.isSafeInteger(cents))
    throw new Error(`Money must be whole cents: ${cents}`);
  const abs = Math.abs(cents);
  const rest = abs % 100;
  const inflow = cents > 0;
  const sign =
    kind === "flow"
      ? inflow
        ? "+"
        : ""
      : cents < 0
        ? MINUS
        : kind === "delta" && inflow
          ? "+"
          : "";
  return {
    sign,
    dollars: grouped.format((abs - rest) / 100),
    fraction:
      display === "auto" && rest === 0 ? "" : String(rest).padStart(2, "0"),
  };
}

/** Plain string form, for chart labels, titles and toasts. */
export function formatMoney(
  cents: number | null,
  kind: MoneyKind = "balance",
  display: CentsDisplay = "always",
): string {
  if (cents === null) return UNKNOWN;
  const { sign, dollars, fraction } = moneyParts(cents, kind, display);
  return `${sign}$${dollars}${fraction && `.${fraction}`}`;
}

/**
 * Which way money went, in words. A transfer is neither spent nor received: it
 * left or reached the account named beside it.
 */
export const flowWord = (cents: number, transfer = false) =>
  transfer
    ? cents > 0
      ? "Moved in"
      : "Moved out"
    : cents > 0
      ? "Received"
      : "Spent";

/** The same with its account: "Left Checking", "Received in Checking". */
export function flowPlace(txn: {
  amountCents: number;
  account: string;
  transfer?: boolean;
}): string {
  const { amountCents, account, transfer } = txn;
  const word = transfer
    ? amountCents > 0
      ? "Arrived in"
      : "Left"
    : amountCents > 0
      ? "Received in"
      : "Spent from";
  return `${word} ${account}`;
}

/** What a screen reader hears for an amount in a ledger. */
export function spokenMoney(
  cents: number | null,
  kind: MoneyKind,
  transfer = false,
): string {
  if (cents === null) return "unknown amount";
  const { dollars, fraction } = moneyParts(cents, "balance");
  const amount = `$${dollars}.${fraction}`;
  if (kind === "flow")
    return `${flowWord(cents, transfer).toLowerCase()} ${amount}`;
  if (cents < 0) return `minus ${amount}`;
  return kind === "delta" && cents > 0 ? `plus ${amount}` : amount;
}

/** `value / unit`, rounded half up, in whole numbers only. */
const rounded = (value: number, unit: number) => {
  const shifted = value + unit / 2;
  return (shifted - (shifted % unit)) / unit;
};

/** Short form for chart axes only: $900, $1.2k, $3M. */
export function compactMoney(cents: number): string {
  if (!Number.isSafeInteger(cents))
    throw new Error(`Money must be whole cents: ${cents}`);
  const abs = Math.abs(cents);
  const sign = cents < 0 ? MINUS : "";
  const dollars = rounded(abs, 100);
  // No minus sign on an amount that rounds to nothing.
  if (dollars < 1000) return `${dollars ? sign : ""}$${dollars}`;
  const tenths = (unit: number) => {
    const n = rounded(abs, unit);
    return `${(n - (n % 10)) / 10}${n % 10 ? `.${n % 10}` : ""}`;
  };
  // Tenths of a thousand, or of a million once that would read "1000k".
  return rounded(abs, 10_000) < 10_000
    ? `${sign}$${tenths(10_000)}k`
    : `${sign}$${tenths(10_000_000)}M`;
}

/**
 * What a money field starts with. A field takes a size, never a direction: the
 * screen around it says whether the money goes in or out.
 */
export function fieldText(cents: number): string {
  if (cents < 0) throw new Error(`A money field takes a magnitude: ${cents}`);
  const { dollars, fraction } = moneyParts(cents);
  return `${dollars}.${fraction}`;
}

/** "1,234.5" or "$1,234.5" to 123450 cents, without floating point. Null when
 * not money. */
export function parseCents(text: string): number | null {
  const match = /^\$?\s*(\d{1,3}(?:,\d{3})*|\d+)?(?:\.(\d{0,2}))?$/.exec(
    text.trim(),
  );
  if (!match || (match[1] === undefined && !match[2])) return null;
  const cents =
    Number((match[1] ?? "0").replaceAll(",", "")) * 100 +
    Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}
