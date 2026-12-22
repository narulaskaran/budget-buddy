// Pairing own-account transfers (step 4 of the typing order).
import { dayNumber } from "./dates.ts";
import { compare } from "./order.ts";
import type { Account, Transaction } from "./types.ts";

export const TRANSFER_WINDOW_DAYS = 5;

export interface TransferPair {
  outId: string;
  inId: string;
}

export interface Candidate {
  transaction: Transaction;
  /** Plaid calls it a transfer or a card payment. */
  categorised: boolean;
}

/** Inflows of one account, amount, currency and day, in id order. */
interface Queue {
  accountId: string;
  ids: string[];
  next: number;
}

/**
 * Takes pairs greedily in this order: both sides categorised before one, then
 * fewest days apart, then earliest outflow (date, id), then earliest inflow
 * (date, id). Inflows are queued by day, so each outflow looks only at the two
 * days that are `gap` away instead of at every equal amount.
 */
export function pairCandidates(
  candidates: readonly Candidate[],
  accounts: ReadonlyMap<string, Account>,
): TransferPair[] {
  const currency = (t: Transaction): string =>
    accounts.get(t.accountId)?.currency ?? "";
  const key = (
    cents: number,
    day: number,
    categorised: boolean,
    money: string,
  ): string => `${cents} ${day} ${categorised} ${money}`;

  const inflows = new Map<string, Queue[]>();
  const queuesOf = new Map<string, Map<string, Queue>>();
  const incoming = new Set<number>();
  const sorted = [...candidates].sort((a, b) =>
    compare(a.transaction.id, b.transaction.id),
  );
  for (const { transaction: t, categorised } of sorted) {
    if (t.amountCents <= 0) continue;
    incoming.add(t.amountCents);
    const at = key(t.amountCents, dayNumber(t.date), categorised, currency(t));
    let queues = inflows.get(at);
    let byAccount = queuesOf.get(at);
    if (!queues || !byAccount) {
      queues = [];
      byAccount = new Map();
      inflows.set(at, queues);
      queuesOf.set(at, byAccount);
    }
    let queue = byAccount.get(t.accountId);
    if (!queue) {
      queue = { accountId: t.accountId, ids: [], next: 0 };
      byAccount.set(t.accountId, queue);
      queues.push(queue);
    }
    queue.ids.push(t.id);
  }

  const outflows = sorted
    .filter((c) => incoming.has(-c.transaction.amountCents))
    .map((c) => ({
      transaction: c.transaction,
      categorised: c.categorised,
      day: dayNumber(c.transaction.date),
      taken: false,
    }))
    .sort((a, b) => a.day - b.day);

  const pairs: TransferPair[] = [];
  for (const sides of [2, 1]) {
    for (let gap = 0; gap <= TRANSFER_WINDOW_DAYS; gap += 1) {
      for (const outflow of outflows) {
        if (outflow.taken) continue;
        const { transaction: out, categorised, day } = outflow;
        const needed = sides - Number(categorised);
        if (needed !== 0 && needed !== 1) continue;
        // The earlier day first: it holds the earlier inflow.
        for (const at of gap ? [day - gap, day + gap] : [day]) {
          let best: Queue | undefined;
          const queues = inflows.get(
            key(-out.amountCents, at, needed === 1, currency(out)),
          );
          for (const q of queues ?? []) {
            const id = q.ids[q.next];
            if (id === undefined || q.accountId === out.accountId) continue;
            if (!best || compare(id, best.ids[best.next]!) < 0) best = q;
          }
          if (best) {
            pairs.push({ outId: out.id, inId: best.ids[best.next]! });
            best.next += 1;
            outflow.taken = true;
            break;
          }
        }
      }
    }
  }
  return pairs.sort((a, b) => compare(a.outId, b.outId));
}
