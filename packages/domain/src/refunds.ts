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

const poolKey = (group: string, excluded: boolean, amount?: number): string =>
  `${excluded} ${amount ?? "any"} ${group}`;

function merchantKeyMemo() {
  const cache = new Map<string, string>();
  return (raw: string): string => {
    let key = cache.get(raw);
    if (key === undefined) {
      key = merchantKey(raw);
      cache.set(raw, key);
    }
    return key;
  };
}

/** A pool per merchant and account, counted or not, overall and by amount. */
function buildPools(
  purchases: readonly Transaction[],
  isExcluded: (t: Transaction) => boolean,
  taken: ReadonlyMap<string, number>,
  wantedGroups: ReadonlyMap<string, { minDay: number; maxDay: number }>,
  wantedAmounts: ReadonlySet<string>,
  normMerchant: (raw: string) => string,
): Map<string, Pool<Purchase>> {
  const members = new Map<string, Purchase[]>();
  for (const t of purchases) {
    const mk = normMerchant(t.merchant);
    if (!mk) continue;
    const group = `${t.accountId}\0${mk}`;
    const span = wantedGroups.get(group);
    if (!span) continue;
    const day = dayNumber(t.date);
    if (day < span.minDay - REFUND_WINDOW_DAYS || day > span.maxDay) continue;
    const excluded = isExcluded(t);
    const purchase: Purchase = {
      transaction: t,
      day,
      left: -t.amountCents - (taken.get(t.id) ?? 0),
      excluded,
      places: [],
    };
    const anyKey = poolKey(group, excluded);
    const anyList = members.get(anyKey);
    if (anyList) anyList.push(purchase);
    else members.set(anyKey, [purchase]);
    const exactAmt = -t.amountCents;
    if (wantedAmounts.has(`${group}\0${exactAmt}`)) {
      const exactKey = poolKey(group, excluded, exactAmt);
      const exactList = members.get(exactKey);
      if (exactList) exactList.push(purchase);
      else members.set(exactKey, [purchase]);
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
    for (let index = 0; index < list.length; index++)
      list[index]!.places.push({ pool, index });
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
  const matches = new Map<
    string,
    { purchase: Transaction; excluded: boolean }
  >();
  if (!inflows.length || !purchases.length) return matches;
  const normMerchant = merchantKeyMemo();
  // Only purchases some inflow could refund (same group, within date span) are worth indexing.
  const wantedGroups = new Map<string, { minDay: number; maxDay: number }>();
  const wantedAmounts = new Set<string>();
  const inflowEntries: { t: Transaction; day: number; group: string }[] = [];
  for (const t of inflows) {
    const mk = normMerchant(t.merchant);
    if (!mk) continue;
    const day = dayNumber(t.date);
    const group = `${t.accountId}\0${mk}`;
    inflowEntries.push({ t, day, group });
    const span = wantedGroups.get(group);
    if (!span) wantedGroups.set(group, { minDay: day, maxDay: day });
    else {
      if (day < span.minDay) span.minDay = day;
      if (day > span.maxDay) span.maxDay = day;
    }
    wantedAmounts.add(`${group}\0${t.amountCents}`);
  }
  if (!inflowEntries.length) return matches;
  const pools = buildPools(
    purchases,
    isExcluded,
    taken,
    wantedGroups,
    wantedAmounts,
    normMerchant,
  );
  inflowEntries.sort((a, b) => a.day - b.day || compare(a.t.id, b.t.id));
  for (const { t, day, group } of inflowEntries) {
    const find = (excluded: boolean, amount?: number) => {
      const pool = pools.get(poolKey(group, excluded, amount));
      if (!pool) return undefined;
      const index = pool.last(day - REFUND_WINDOW_DAYS, day, t.amountCents);
      return index < 0 ? undefined : pool.items[index];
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
