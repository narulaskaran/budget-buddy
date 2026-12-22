// Matching money back to the purchase it refunds (step 5 of the typing order).
import { dayNumber } from "./dates.ts";
import { compare, merchantKey } from "./order.ts";
import { Pool } from "./pool.ts";
import type { Transaction } from "./types.ts";

export const REFUND_WINDOW_DAYS = 90;

interface Purchase {
  transaction: Transaction;
  day: number;
  /** Cents not yet refunded. */
  left: number;
  excluded: boolean;
  /** The pools holding it, to update as it is refunded. */
  places: { pool: Pool<Purchase>; index: number }[];
}

const merchantAccount = (t: Transaction): string =>
  JSON.stringify([t.accountId, merchantKey(t.merchant)]);
const poolKey = (group: string, excluded: boolean, amount?: number): string =>
  `${excluded} ${amount ?? "any"} ${group}`;

/** A pool per merchant and account, counted or not, overall and by amount. */
function buildPools(
  purchases: readonly Transaction[],
  isExcluded: (t: Transaction) => boolean,
  taken: ReadonlyMap<string, number>,
): Map<string, Pool<Purchase>> {
  const members = new Map<string, Purchase[]>();
  for (const t of purchases) {
    if (!merchantKey(t.merchant)) continue;
    const excluded = isExcluded(t);
    const purchase = {
      transaction: t,
      day: dayNumber(t.date),
      left: -t.amountCents - (taken.get(t.id) ?? 0),
      excluded,
      places: [],
    };
    const group = merchantAccount(t);
    for (const key of [
      poolKey(group, excluded),
      poolKey(group, excluded, -t.amountCents),
    ]) {
      const list = members.get(key);
      if (list) list.push(purchase);
      else members.set(key, [purchase]);
    }
  }
  const pools = new Map<string, Pool<Purchase>>();
  for (const [key, list] of members) {
    // Latest day wins, then the smallest id: the pool returns the last one.
    list.sort(
      (a, b) => a.day - b.day || compare(b.transaction.id, a.transaction.id),
    );
    const pool = new Pool(
      list,
      (p) => p.day,
      (p) => p.left,
    );
    list.forEach((p, index) => p.places.push({ pool, index }));
    pools.set(key, pool);
  }
  return pools;
}

/**
 * Refunds, taken oldest first (then by id), mapped to their purchase. Together
 * they never exceed it. Of several purchases, one that counts is preferred, then
 * the same amount, then the latest. `taken` is what refunds outside `inflows`
 * have already had from a purchase.
 */
export function matchRefunds(
  inflows: readonly Transaction[],
  purchases: readonly Transaction[],
  isExcluded: (t: Transaction) => boolean,
  taken: ReadonlyMap<string, number> = new Map(),
): Map<string, { purchase: Transaction; excluded: boolean }> {
  // Only purchases some inflow could refund are worth indexing.
  const wanted = new Set(inflows.map(merchantAccount));
  const pools = buildPools(
    purchases.filter((p) => wanted.has(merchantAccount(p))),
    isExcluded,
    taken,
  );
  const matches = new Map<
    string,
    { purchase: Transaction; excluded: boolean }
  >();
  const oldestFirst = [...inflows].sort(
    (a, b) => compare(a.date, b.date) || compare(a.id, b.id),
  );
  for (const t of oldestFirst) {
    const day = dayNumber(t.date);
    const group = merchantAccount(t);
    const find = (excluded: boolean, amount?: number) => {
      const pool = pools.get(poolKey(group, excluded, amount));
      const index = pool?.last(day - REFUND_WINDOW_DAYS, day, t.amountCents);
      return index === undefined ? undefined : pool?.items[index];
    };
    const purchase =
      find(false, t.amountCents) ??
      find(false) ??
      find(true, t.amountCents) ??
      find(true);
    if (!purchase) continue;
    purchase.left -= t.amountCents;
    for (const { pool, index } of purchase.places)
      pool.set(index, purchase.left);
    matches.set(t.id, {
      purchase: purchase.transaction,
      excluded: purchase.excluded,
    });
  }
  return matches;
}
