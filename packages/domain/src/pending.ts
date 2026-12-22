// Pending to posted: whose user edits carry over to which posted row. Totals
// never depend on the answer.
import { daysBetween } from "./dates.ts";
import { byId, indexById, merchantKey } from "./order.ts";
import type { Transaction } from "./types.ts";
import { checkTransaction } from "./validate.ts";

export const PENDING_WINDOW_DAYS = 10;

export interface PendingMatches {
  carry: { pendingId: string; postedId: string; via: "link" | "match" }[];
  /** Ambiguous: put to the user in To Review. */
  ask: { pendingId: string; candidateIds: string[] }[];
  unmatched: string[];
}

/** Equal amount, or an outflow larger by at most 30% or $5. */
function amountFits(pendingCents: number, postedCents: number): boolean {
  if (pendingCents === postedCents) return true;
  if (pendingCents >= 0 || postedCents >= 0) return false;
  const extra = pendingCents - postedCents;
  return extra > 0 && (extra <= 500 || extra * 10 <= -pendingCents * 3);
}

const isCandidate = (pending: Transaction, posted: Transaction): boolean =>
  pending.accountId === posted.accountId &&
  merchantKey(pending.merchant) !== "" &&
  merchantKey(pending.merchant) === merchantKey(posted.merchant) &&
  Math.abs(daysBetween(pending.date, posted.date)) <= PENDING_WINDOW_DAYS &&
  amountFits(pending.amountCents, posted.amountCents);

/**
 * `removedPending` are the pending rows a sync removed; `posted` the posted rows
 * it added. A provider link is followed. Otherwise a pair is matched only when
 * each row is the other's sole candidate; anything else with a candidate is asked.
 */
export function matchPending(
  removedPending: readonly Transaction[],
  posted: readonly Transaction[],
): PendingMatches {
  const both = [...removedPending, ...posted];
  indexById(both, "transaction");
  for (const t of both) checkTransaction(t);
  const rows = byId(posted.filter((p) => !p.pending));
  const unlinked = rows.filter((p) => p.pendingTransactionId === undefined);
  const result: PendingMatches = { carry: [], ask: [], unmatched: [] };
  const open: Transaction[] = [];
  for (const pending of byId(removedPending)) {
    const linked = rows.filter((p) => p.pendingTransactionId === pending.id);
    const [first, second] = linked;
    if (!first) open.push(pending);
    else if (!second)
      result.carry.push({
        pendingId: pending.id,
        postedId: first.id,
        via: "link",
      });
    else
      result.ask.push({
        pendingId: pending.id,
        candidateIds: linked.map((p) => p.id),
      });
  }
  for (const pending of open) {
    const candidates = unlinked.filter((p) => isCandidate(pending, p));
    const [only] = candidates;
    if (!only) result.unmatched.push(pending.id);
    else if (
      candidates.length === 1 &&
      open.filter((other) => isCandidate(other, only)).length === 1
    ) {
      result.carry.push({
        pendingId: pending.id,
        postedId: only.id,
        via: "match",
      });
    } else
      result.ask.push({
        pendingId: pending.id,
        candidateIds: candidates.map((p) => p.id),
      });
  }
  result.carry.sort((a, b) => (a.pendingId < b.pendingId ? -1 : 1));
  result.ask.sort((a, b) => (a.pendingId < b.pendingId ? -1 : 1));
  return result;
}
