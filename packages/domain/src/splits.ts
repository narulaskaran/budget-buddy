// Splits and spreading. Both always conserve the total to the cent.
import { byId } from "./order.ts";
import type { Split, Transaction } from "./types.ts";

/** Why a set of splits cannot be saved, or null when it can. */
export function splitError(
  parent: Pick<Transaction, "id" | "amountCents">,
  splits: readonly Split[],
): string | null {
  if (splits.length === 0) return "A split needs at least one part";
  if (splits.some((s) => s.transactionId !== parent.id))
    return "Every part must belong to the transaction";
  if (new Set(splits.map((s) => s.id)).size !== splits.length)
    return "Split ids must be unique";
  if (!splits.every((s) => Number.isSafeInteger(s.amountCents)))
    return "Split amounts must be integer cents";
  const sum = splits.reduce((total, s) => total + s.amountCents, 0);
  return sum === parent.amountCents
    ? null
    : `Parts sum to ${sum}, not ${parent.amountCents}`;
}

/**
 * Splits that sum to the parent's current amount. If it has changed since they
 * were made, the difference goes into an uncategorised, flagged split (or is
 * folded into the one added last time). An unsplit transaction stays unsplit.
 */
export function reconcileSplits(
  parent: Pick<Transaction, "id" | "amountCents">,
  splits: readonly Split[],
): Split[] {
  const own = byId(splits.filter((s) => s.transactionId === parent.id));
  let difference =
    parent.amountCents - own.reduce((total, s) => total + s.amountCents, 0);
  if (own.length === 0 || difference === 0) return own;
  const earlier = own.find((s) => s.flagged && s.categoryId === null);
  if (earlier) {
    difference += earlier.amountCents;
    const others = own.filter((s) => s !== earlier);
    return difference === 0
      ? others
      : byId([...others, { ...earlier, amountCents: difference }]);
  }
  const taken = new Set(own.map((s) => s.id));
  let id = `${parent.id}:difference`;
  for (let n = 2; taken.has(id); n += 1) id = `${parent.id}:difference-${n}`;
  return [
    ...own,
    {
      id,
      transactionId: parent.id,
      categoryId: null,
      amountCents: difference,
      flagged: true,
    },
  ];
}

/** n equal parts truncated toward zero; the first takes the remainder. */
export function spreadAmount(cents: number, months: number): number[] {
  if (![1, 3, 6, 12].includes(months))
    throw new Error(`Cannot spread over ${months} months`);
  if (!Number.isSafeInteger(cents))
    throw new Error(`Not integer cents: ${cents}`);
  const part = Math.trunc(cents / months) || 0;
  return Array.from({ length: months }, (_, i) =>
    i === 0 ? cents - part * (months - 1) : part,
  );
}
