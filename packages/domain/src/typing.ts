// Transaction typing (SPEC section 5): first match wins, in the spec's order.
import { daysBetween } from './dates.ts';
import { byId, compare, indexById, merchantKey } from './order.ts';
import { reconcileSplits } from './splits.ts';
import type { Facts, Split, Transaction, TransactionType } from './types.ts';

export const TRANSFER_WINDOW_DAYS = 5;
export const REFUND_WINDOW_DAYS = 90;

export interface Typing {
  type: TransactionType;
  reason: 'user' | 'rule' | 'recurring' | 'card-payment' | 'transfer-pair' | 'refund' | 'income' | 'unpaired-transfer' | 'default';
  needsReview: boolean;
  pairedWith?: string;
  /** Set on refunds: the purchase matched, and what the refund takes from it. */
  refundOf?: string;
  inheritedCategoryId?: string | null;
  inheritedExcluded?: boolean;
}

export interface TransferPair {
  outId: string;
  inId: string;
}

/**
 * The rows that count: not deleted, not voided, and not a pending row that a
 * posted row says it replaces. Sorted by id.
 */
export function activeTransactions(transactions: readonly Transaction[]): Transaction[] {
  const live = [...indexById(transactions, 'transaction').values()].filter((t) => !t.deleted && !t.voided);
  const replaced = new Set(live.filter((t) => !t.pending).map((t) => t.pendingTransactionId));
  return live.filter((t) => !(t.pending && replaced.has(t.id)));
}

const isCardPayment = (t: Transaction): boolean =>
  Boolean(t.plaidDetailed?.endsWith('CREDIT_CARD_PAYMENT') || t.plaidPrimary?.endsWith('CREDIT_CARD_PAYMENT'));
const isPlaidTransfer = (t: Transaction): boolean =>
  t.plaidPrimary === 'TRANSFER_IN' || t.plaidPrimary === 'TRANSFER_OUT';

/** Step 1: the user, then a rule, then a recurring match. */
function chosenType(t: Transaction, recurring: ReadonlySet<string>): Typing | undefined {
  if (t.userType) return { type: t.userType, reason: 'user', needsReview: false };
  if (t.ruleType) return { type: t.ruleType, reason: 'rule', needsReview: false };
  if (recurring.has(t.id)) return { type: 'regular', reason: 'recurring', needsReview: false };
  return undefined;
}

export function recurringTransactionIds(occurrences: Facts['occurrences']): Set<string> {
  return new Set(occurrences.flatMap((o) => (!o.skipped && o.matchedTransactionId ? [o.matchedTransactionId] : [])));
}

/**
 * Pairs own-account transfers: opposite signs, equal amounts, different accounts
 * in one currency, at most 5 days apart, and at least one side that Plaid calls
 * a transfer or card payment. A row joins at most one pair. When several pairs
 * are possible they are taken greedily in this order: both sides categorised
 * before one, then fewest days apart, then earliest outflow (date, id), then
 * earliest inflow (date, id). Rows the user or a rule typed as something other
 * than a transfer, and recurring matches, are never paired.
 */
export function pairTransfers(facts: Pick<Facts, 'accounts' | 'transactions' | 'occurrences'>): TransferPair[] {
  const accounts = indexById(facts.accounts, 'account');
  const recurring = recurringTransactionIds(facts.occurrences);
  const pool = activeTransactions(facts.transactions).filter(
    (t) => (chosenType(t, recurring)?.type ?? 'transfer') === 'transfer',
  );
  const categorised = (t: Transaction): number => (isPlaidTransfer(t) || isCardPayment(t) ? 1 : 0);
  const inflows = new Map<number, Transaction[]>();
  for (const t of pool) {
    if (t.amountCents > 0) inflows.set(t.amountCents, [...(inflows.get(t.amountCents) ?? []), t]);
  }

  const candidates = pool
    .filter((out) => out.amountCents < 0)
    .flatMap((out) =>
      (inflows.get(-out.amountCents) ?? []).map((into) => ({
        out,
        into,
        sides: categorised(out) + categorised(into),
        gap: Math.abs(daysBetween(out.date, into.date)),
      })),
    )
    .filter(
      ({ out, into, sides, gap }) =>
        sides > 0 &&
        gap <= TRANSFER_WINDOW_DAYS &&
        out.accountId !== into.accountId &&
        accounts.get(out.accountId)?.currency === accounts.get(into.accountId)?.currency,
    )
    .sort(
      (a, b) =>
        b.sides - a.sides ||
        a.gap - b.gap ||
        compare(a.out.date, b.out.date) ||
        compare(a.out.id, b.out.id) ||
        compare(a.into.date, b.into.date) ||
        compare(a.into.id, b.into.id),
    );

  const used = new Set<string>();
  const pairs: TransferPair[] = [];
  for (const { out, into } of candidates) {
    if (used.has(out.id) || used.has(into.id)) continue;
    used.add(out.id).add(into.id);
    pairs.push({ outId: out.id, inId: into.id });
  }
  return pairs.sort((a, b) => compare(a.outId, b.outId));
}

/** Types every active transaction, keyed by id. */
export function typeTransactions(
  facts: Pick<Facts, 'accounts' | 'transactions' | 'splits' | 'occurrences' | 'categories' | 'groups'>,
): Map<string, Typing> {
  const active = activeTransactions(facts.transactions);
  const recurring = recurringTransactionIds(facts.occurrences);
  const partner = new Map<string, string>();
  for (const { outId, inId } of pairTransfers(facts)) partner.set(outId, inId).set(inId, outId);

  /** Every step except the refund one, which needs the purchases typed first. */
  const typeOf = (t: Transaction): Typing => {
    const pairedWith = partner.get(t.id);
    const paired = pairedWith === undefined ? {} : { pairedWith };
    const chosen = chosenType(t, recurring);
    if (chosen) return { ...chosen, ...(chosen.type === 'transfer' ? paired : {}) };
    if (isCardPayment(t)) return { type: 'transfer', reason: 'card-payment', needsReview: false, ...paired };
    if (pairedWith !== undefined) return { type: 'transfer', reason: 'transfer-pair', needsReview: false, pairedWith };
    if (t.plaidPrimary === 'INCOME') return { type: 'income', reason: 'income', needsReview: false };
    if (isPlaidTransfer(t)) return { type: 'transfer', reason: 'unpaired-transfer', needsReview: true };
    return { type: 'regular', reason: 'default', needsReview: false };
  };
  const typings = new Map(active.map((t) => [t.id, typeOf(t)]));

  const excludedGroups = new Set(facts.groups.filter((g) => g.excluded).map((g) => g.id));
  const excludedCategories = new Set(
    facts.categories.filter((c) => c.excluded || excludedGroups.has(c.groupId)).map((c) => c.id),
  );
  const splitsOf = new Map<string, Split[]>();
  for (const s of facts.splits) splitsOf.set(s.transactionId, [...(splitsOf.get(s.transactionId) ?? []), s]);
  const hidden = (categoryId: string | null): boolean => categoryId !== null && excludedCategories.has(categoryId);
  /** None of the purchase counts: it, or every one of its parts, is excluded. */
  const isExcluded = (t: Transaction): boolean => {
    if (t.excluded) return true;
    const parts = splitsOf.get(t.id);
    return parts ? reconcileSplits(t, parts).every((s) => s.excluded || hidden(s.categoryId)) : hidden(t.categoryId);
  };

  const purchases = new Map<string, Transaction[]>();
  const merchantAccount = (t: Transaction): string => JSON.stringify([t.accountId, merchantKey(t.merchant)]);
  for (const t of active) {
    if (t.amountCents < 0 && typings.get(t.id)?.type === 'regular' && merchantKey(t.merchant)) {
      purchases.set(merchantAccount(t), [...(purchases.get(merchantAccount(t)) ?? []), t]);
    }
  }

  for (const t of byId(active)) {
    const current = typings.get(t.id);
    // Refunds come after the choices, card payments and pairs, before income.
    if (t.amountCents <= 0 || !current || !['income', 'unpaired-transfer', 'default'].includes(current.reason)) continue;
    const [purchase] = (purchases.get(merchantAccount(t)) ?? [])
      .filter((p) => {
        const age = daysBetween(p.date, t.date);
        return age >= 0 && age <= REFUND_WINDOW_DAYS;
      })
      // Prefer a counted purchase, then the same amount, then the latest one.
      .sort(
        (a, b) =>
          Number(isExcluded(a)) - Number(isExcluded(b)) ||
          Number(b.amountCents === -t.amountCents) - Number(a.amountCents === -t.amountCents) ||
          compare(b.date, a.date) ||
          compare(a.id, b.id),
      );
    if (!purchase) continue;
    const ownCategory = ['user', 'rule', 'agent'].includes(t.categorySource ?? '');
    const split = splitsOf.has(purchase.id);
    typings.set(t.id, {
      type: 'regular',
      reason: 'refund',
      // Money back that exceeds the purchase may not be a refund at all, and a
      // split purchase does not say which category it belongs to.
      needsReview: t.amountCents > -purchase.amountCents || (split && !ownCategory),
      refundOf: purchase.id,
      ...(ownCategory
        ? {}
        : { inheritedCategoryId: split ? null : purchase.categoryId, inheritedExcluded: isExcluded(purchase) }),
    });
  }
  return typings;
}
