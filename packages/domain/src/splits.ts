// Splits and spreading. Both always conserve the total to the cent.
import { checkCents, MAX_CENTS, total } from "./money.ts";
import { byId } from "./order.ts";
import type { Split, Transaction } from "./types.ts";

export function splitsByParent(splits: readonly Split[]): Map<string, Split[]> {
  const parents = new Map<string, Split[]>();
  for (const s of splits) {
    const own = parents.get(s.transactionId);
    if (own) own.push(s);
    else parents.set(s.transactionId, [s]);
  }
  return parents;
}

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
  const amounts = [parent.amountCents, ...splits.map((s) => s.amountCents)];
  if (!amounts.every((a) => Number.isInteger(a) && Math.abs(a) <= MAX_CENTS))
    return "Split amounts must be whole cents within 10^12";
  const sum = total(splits.map((s) => s.amountCents));
  return sum === parent.amountCents
    ? null
    : `Parts sum to ${sum}, not ${parent.amountCents}`;
}

/**
 * Splits that sum to the parent's current amount. If it has changed since they
 * were made, the difference goes into an uncategorized, flagged split (or is
 * folded into the one added last time). An unsplit transaction stays unsplit.
 * A new split's id starts `unsaved:`; the caller gives it a real one.
 */
export function reconcileSplits(
  parent: Pick<Transaction, "id" | "amountCents">,
  splits: readonly Split[],
): Split[] {
  const own = byId(splits.filter((s) => s.transactionId === parent.id));
  checkCents(parent.amountCents, `Amount of ${parent.id}`);
  for (const s of own) checkCents(s.amountCents, `Amount of split ${s.id}`);
  let difference = total([
    parent.amountCents,
    ...own.map((s) => -s.amountCents),
  ]);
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
  // Not a real id: the caller assigns one when it saves this split.
  let id = `unsaved:${parent.id}:difference`;
  for (let n = 2; taken.has(id); n += 1)
    id = `unsaved:${parent.id}:difference-${n}`;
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
  checkCents(cents, "Spread amount");
  const part = Math.trunc(cents / months) || 0;
  return Array.from({ length: months }, (_, i) =>
    i === 0 ? cents - part * (months - 1) : part,
  );
}
