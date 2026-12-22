// The connector boundary: Plaid decimals and signs become stored integer cents.
import type { AccountKind } from "./types.ts";

/** Largest single amount accepted: 10^12 cents, ten billion dollars. */
export const MAX_CENTS = 1e12;

export function checkCents(cents: number, what: string): void {
  if (!Number.isInteger(cents) || Math.abs(cents) > MAX_CENTS)
    throw new Error(`${what} must be whole cents within 10^12: ${cents}`);
}

/**
 * Exact sum, whatever the order. Throws rather than return a total that a
 * number cannot hold to the cent.
 */
export function total(values: readonly number[]): number {
  let sum = 0;
  let exact = true;
  for (const v of values) {
    sum += v;
    exact &&= Number.isSafeInteger(sum);
  }
  // Only a running total that leaves the safe range needs the slow, exact way.
  if (!exact) sum = Number(values.reduce((acc, v) => acc + BigInt(v), 0n));
  if (!Number.isSafeInteger(sum))
    throw new Error(`Total leaves the safe integer range: ${sum}`);
  return sum;
}

/** Negation that never produces -0. */
export const negate = (cents: number): number => (cents === 0 ? 0 : -cents);

/**
 * Rounds to the nearest cent, halves away from zero. Works on the number's
 * shortest decimal form, so 1.005 is 101 cents although the binary value is
 * slightly below the half.
 */
export function decimalToCents(value: number): number {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(value));
  if (!match) throw new Error(`Not a finite amount: ${value}`);
  const [, sign, whole = "", fraction = "", exponent = "0"] = match;
  const digits = whole + fraction;
  // Position in `digits` of the cent boundary.
  const boundary = whole.length + Number(exponent) + 2;
  const kept =
    boundary > 0 ? digits.slice(0, boundary).padEnd(boundary, "0") : "0";
  const next = boundary >= 0 ? (digits[boundary] ?? "0") : "0";
  const cents = Number(kept) + (next >= "5" ? 1 : 0);
  if (cents > MAX_CENTS) throw new Error(`Amount out of range: ${value}`);
  return sign ? negate(cents) : cents;
}

/** Transaction and investment-transaction amounts: Plaid's sign is negated. */
export const plaidAmountToCents = (amount: number): number =>
  negate(decimalToCents(amount));

/** `balances.current`: negated for debts. A missing balance stays unknown. */
export function plaidBalanceToCents(
  current: number | null,
  kind: AccountKind,
): number | null {
  if (current === null) return null;
  const cents = decimalToCents(current);
  return kind === "credit" || kind === "loan" ? negate(cents) : cents;
}
