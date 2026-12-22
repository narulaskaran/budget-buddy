// Transaction typing (SPEC section 5): first match wins, in the spec's order.
import { daysBetween } from "./dates.ts";
import { compare, indexById, merchantKey } from "./order.ts";
import { reconcileSplits } from "./splits.ts";
import type {
  Account,
  Facts,
  Split,
  Transaction,
  TransactionType,
} from "./types.ts";

export const TRANSFER_WINDOW_DAYS = 5;
export const REFUND_WINDOW_DAYS = 90;

export interface Typing {
  type: TransactionType;
  reason:
    | "user"
    | "rule"
    | "recurring"
    | "card-payment"
    | "loan-inflow"
    | "transfer-pair"
    | "refund"
    | "income"
    | "unpaired-transfer"
    | "default";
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
export function activeTransactions(
  transactions: readonly Transaction[],
): Transaction[] {
  const live = [...indexById(transactions, "transaction").values()].filter(
    (t) => !t.deleted && !t.voided,
  );
  const replaced = new Set(
    live.filter((t) => !t.pending).map((t) => t.pendingTransactionId),
  );
  return live.filter((t) => !(t.pending && replaced.has(t.id)));
}

const isCardPayment = (t: Transaction): boolean =>
  Boolean(
    t.plaidDetailed?.endsWith("CREDIT_CARD_PAYMENT") ||
    t.plaidPrimary?.endsWith("CREDIT_CARD_PAYMENT"),
  );
const isPlaidTransfer = (t: Transaction): boolean =>
  t.plaidPrimary === "TRANSFER_IN" || t.plaidPrimary === "TRANSFER_OUT";

/** Step 1: the user, then a rule. */
function chosenType(t: Transaction): Typing | undefined {
  if (t.userType)
    return { type: t.userType, reason: "user", needsReview: false };
  if (t.ruleType)
    return { type: t.ruleType, reason: "rule", needsReview: false };
  return undefined;
}

/**
 * Money arriving on a loan account. The side that paid it is what counts, so
 * this side is a transfer and is never paired: pairing would hide both.
 */
const isLoanInflow = (
  t: Transaction,
  accounts: ReadonlyMap<string, Account>,
): boolean => t.amountCents > 0 && accounts.get(t.accountId)?.kind === "loan";

/**
 * No Plaid category, or Plaid's OTHER, and no category anyone has chosen. Only
 * such a row may be the uncategorised side of a transfer.
 */
const isBlank = (t: Transaction): boolean =>
  (t.plaidPrimary === undefined || t.plaidPrimary === "OTHER") &&
  !["user", "rule", "agent"].includes(t.categorySource ?? "");

export function recurringTransactionIds(
  occurrences: Facts["occurrences"],
): Set<string> {
  return new Set(
    occurrences.flatMap((o) =>
      !o.skipped && o.matchedTransactionId ? [o.matchedTransactionId] : [],
    ),
  );
}

/**
 * Pairs own-account transfers: opposite signs, equal amounts, different accounts
 * in one currency, at most 5 days apart, and at least one side that Plaid calls
 * a transfer or card payment. The other side is one too, or is blank: a purchase
 * or a paycheck never pairs by coincidence. A row joins at most one pair. When
 * several pairs are possible they are taken greedily in this order: both sides
 * categorised before one, then fewest days apart, then earliest outflow (date,
 * id), then earliest inflow (date, id). Rows the user or a rule typed as other
 * than a transfer, recurring matches that are not card payments, and inflows to
 * loan accounts are never paired.
 */
export function pairTransfers(
  facts: Pick<Facts, "accounts" | "transactions" | "occurrences">,
): TransferPair[] {
  const accounts = indexById(facts.accounts, "account");
  const recurring = recurringTransactionIds(facts.occurrences);
  const categorised = (t: Transaction): number =>
    isPlaidTransfer(t) || isCardPayment(t) ? 1 : 0;
  const mayPair = (t: Transaction): boolean => {
    const chosen = chosenType(t);
    if (chosen) return chosen.type === "transfer";
    if (isLoanInflow(t, accounts)) return false;
    if (isCardPayment(t)) return true;
    return !recurring.has(t.id) && (isPlaidTransfer(t) || isBlank(t));
  };
  const pool = activeTransactions(facts.transactions).filter(mayPair);
  const inflows = new Map<number, Transaction[]>();
  for (const t of pool) {
    if (t.amountCents > 0)
      inflows.set(t.amountCents, [...(inflows.get(t.amountCents) ?? []), t]);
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
        accounts.get(out.accountId)?.currency ===
          accounts.get(into.accountId)?.currency,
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
  facts: Pick<
    Facts,
    | "accounts"
    | "transactions"
    | "splits"
    | "occurrences"
    | "categories"
    | "groups"
  >,
): Map<string, Typing> {
  const active = activeTransactions(facts.transactions);
  const recurring = recurringTransactionIds(facts.occurrences);
  const partner = new Map<string, string>();
  for (const { outId, inId } of pairTransfers(facts))
    partner.set(outId, inId).set(inId, outId);

  const accounts = indexById(facts.accounts, "account");
  /** Every step except the refund one, which needs the purchases typed first. */
  const typeOf = (t: Transaction): Typing => {
    const pairedWith = partner.get(t.id);
    const paired = pairedWith === undefined ? {} : { pairedWith };
    const chosen = chosenType(t);
    if (chosen)
      return { ...chosen, ...(chosen.type === "transfer" ? paired : {}) };
    if (isCardPayment(t))
      return {
        type: "transfer",
        reason: "card-payment",
        needsReview: false,
        ...paired,
      };
    if (isLoanInflow(t, accounts))
      return { type: "transfer", reason: "loan-inflow", needsReview: false };
    if (recurring.has(t.id))
      return { type: "regular", reason: "recurring", needsReview: false };
    if (pairedWith !== undefined)
      return {
        type: "transfer",
        reason: "transfer-pair",
        needsReview: false,
        pairedWith,
      };
    if (t.plaidPrimary === "INCOME")
      return { type: "income", reason: "income", needsReview: false };
    if (isPlaidTransfer(t))
      return {
        type: "transfer",
        reason: "unpaired-transfer",
        needsReview: true,
      };
    // An unexplained inflow lowers spending, so it is asked about.
    return {
      type: "regular",
      reason: "default",
      needsReview: t.amountCents > 0,
    };
  };
  const typings = new Map(active.map((t) => [t.id, typeOf(t)]));

  const excludedGroups = new Set(
    facts.groups.filter((g) => g.excluded).map((g) => g.id),
  );
  const excludedCategories = new Set(
    facts.categories
      .filter((c) => c.excluded || excludedGroups.has(c.groupId))
      .map((c) => c.id),
  );
  const splitsOf = new Map<string, Split[]>();
  for (const s of facts.splits)
    splitsOf.set(s.transactionId, [
      ...(splitsOf.get(s.transactionId) ?? []),
      s,
    ]);
  const hidden = (categoryId: string | null): boolean =>
    categoryId !== null && excludedCategories.has(categoryId);
  /** None of the purchase counts: it, or every one of its parts, is excluded. */
  const isExcluded = (t: Transaction): boolean => {
    if (t.excluded) return true;
    const parts = splitsOf.get(t.id);
    return parts
      ? reconcileSplits(t, parts).every(
          (s) => s.excluded || hidden(s.categoryId),
        )
      : hidden(t.categoryId);
  };

  const purchases = new Map<string, Transaction[]>();
  const merchantAccount = (t: Transaction): string =>
    JSON.stringify([t.accountId, merchantKey(t.merchant)]);
  for (const t of active) {
    if (
      t.amountCents < 0 &&
      typings.get(t.id)?.type === "regular" &&
      merchantKey(t.merchant)
    ) {
      purchases.set(merchantAccount(t), [
        ...(purchases.get(merchantAccount(t)) ?? []),
        t,
      ]);
    }
  }

  // Refunds are taken oldest first, and together never exceed their purchase.
  const refunded = new Map<string, number>();
  for (const t of [...active].sort(
    (a, b) => compare(a.date, b.date) || compare(a.id, b.id),
  )) {
    const current = typings.get(t.id);
    // Only rows no earlier step explains, and that Plaid calls neither income nor a transfer.
    if (t.amountCents <= 0 || current?.reason !== "default") continue;
    const [purchase] = (purchases.get(merchantAccount(t)) ?? [])
      .filter((p) => {
        const age = daysBetween(p.date, t.date);
        const left = -p.amountCents - (refunded.get(p.id) ?? 0);
        return age >= 0 && age <= REFUND_WINDOW_DAYS && t.amountCents <= left;
      })
      // Prefer a counted purchase, then the same amount, then the latest one.
      .sort(
        (a, b) =>
          Number(isExcluded(a)) - Number(isExcluded(b)) ||
          Number(b.amountCents === -t.amountCents) -
            Number(a.amountCents === -t.amountCents) ||
          compare(b.date, a.date) ||
          compare(a.id, b.id),
      );
    if (!purchase) continue;
    refunded.set(purchase.id, (refunded.get(purchase.id) ?? 0) + t.amountCents);
    const ownCategory = ["user", "rule", "agent"].includes(
      t.categorySource ?? "",
    );
    const split = splitsOf.has(purchase.id);
    typings.set(t.id, {
      type: "regular",
      reason: "refund",
      // A split purchase does not say which category the money belongs to.
      needsReview: split && !ownCategory,
      refundOf: purchase.id,
      ...(ownCategory
        ? {}
        : {
            inheritedCategoryId: split ? null : purchase.categoryId,
            inheritedExcluded: isExcluded(purchase),
          }),
    });
  }
  return typings;
}
