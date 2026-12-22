// The connector boundary: Plaid decimals and signs become stored integer cents.
import type { AccountKind } from "./types.ts";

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
  if (!Number.isSafeInteger(cents))
    throw new Error(`Amount out of range: ${value}`);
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
