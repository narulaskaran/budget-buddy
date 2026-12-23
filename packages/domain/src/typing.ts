// Transaction typing (SPEC section 5): first match wins, in the spec's order.
import { indexById } from "./order.ts";
import { pairCandidates } from "./pairing.ts";
import type { TransferPair } from "./pairing.ts";
import { matchRefunds } from "./refunds.ts";
import { reconcileSplits, splitsByParent } from "./splits.ts";
import { checkFacts } from "./validate.ts";
import type {
  Account,
  Facts,
  Split,
  Transaction,
  TransactionType,
} from "./types.ts";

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
const isOther = (category: string | undefined): boolean =>
  category === undefined || category === "OTHER" || category === "OTHER_OTHER";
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
 * such a row may be the uncategorized side of a transfer.
 */
const isBlank = (t: Transaction): boolean =>
  isOther(t.plaidPrimary) &&
  isOther(t.plaidDetailed) &&
  !["user", "rule", "agent"].includes(t.categorySource ?? "");

export function recurringTransactionIds(
  occurrences: Facts["occurrences"],
): Set<string> {
  return new Set(
    occurrences.flatMap((o) =>
      !o.skipped && !o.income && o.matchedTransactionId
        ? [o.matchedTransactionId]
        : [],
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
export function pairTransfers(facts: Facts): TransferPair[] {
  checkFacts(facts);
  return pairRows(facts);
}

export function pairRows(
  facts: Pick<Facts, "accounts" | "occurrences" | "transactions">,
  active = activeTransactions(facts.transactions),
): TransferPair[] {
  const accounts = indexById(facts.accounts, "account");
  const recurring = recurringTransactionIds(facts.occurrences);
  const candidates = active
    .filter((t) => mayPair(t, accounts, recurring))
    .map((t) => ({
      transaction: t,
      categorised: isPlaidTransfer(t) || isCardPayment(t),
    }));
  return pairCandidates(candidates, accounts);
}

/** Whether a row can be one side of a pair at all, whatever else exists. */
export function mayPair(
  t: Transaction,
  accounts: ReadonlyMap<string, Account>,
  recurring: ReadonlySet<string>,
): boolean {
  // Its other side is Venmo, not another line of the same size.
  if (t.payment === "moved") return false;
  const chosen = chosenType(t);
  if (chosen) return chosen.type === "transfer";
  if (isLoanInflow(t, accounts) || t.payment) return false;
  if (isCardPayment(t)) return true;
  return !recurring.has(t.id) && (isPlaidTransfer(t) || isBlank(t));
}

/**
 * Every step of the order except the refund one, which needs the purchases typed
 * first. `pairedWith` is the other side of the row's transfer pair, if any.
 */
export function baseTyping(
  t: Transaction,
  accounts: ReadonlyMap<string, Account>,
  recurring: ReadonlySet<string>,
  pairedWith: string | undefined,
): Typing {
  const paired = pairedWith === undefined ? {} : { pairedWith };
  // Known to be a transfer, so a rule about its name can't count it twice.
  if (t.payment === "moved" && !t.userType)
    return {
      type: "transfer",
      reason: "transfer-pair",
      needsReview: false,
      ...paired,
    };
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
  if (t.payment && pairedWith === undefined)
    return {
      type: "regular",
      reason: "default",
      needsReview: t.payment === "unfiled",
    };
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
    return { type: "transfer", reason: "unpaired-transfer", needsReview: true };
  // An unexplained inflow lowers spending, so it is asked about.
  return {
    type: "regular",
    reason: "default",
    needsReview: t.amountCents > 0,
  };
}

/** Rows nothing explains: not Plaid income, a transfer or a known payment. */
export const mayRefund = (t: Transaction, typing: Typing): boolean =>
  t.amountCents > 0 &&
  !t.payment &&
  (typing.reason === "default" || typing.reason === "refund");

/** Rows money can be refunded against. */
export const mayBeRefunded = (t: Transaction, typing: Typing): boolean =>
  t.amountCents < 0 && typing.type === "regular";

/**
 * Step 5: the typing of each inflow that is a refund. `taken` is what earlier
 * refunds, not among `inflows`, already take from a purchase.
 */
export function refundTypings(
  inflows: readonly Transaction[],
  purchases: readonly Transaction[],
  splitsOf: ReadonlyMap<string, Split[]>,
  hiddenCategories: ReadonlySet<string>,
  taken?: ReadonlyMap<string, number>,
): Map<string, Typing> {
  const hidden = (categoryId: string | null): boolean =>
    categoryId !== null && hiddenCategories.has(categoryId);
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

  const matches = matchRefunds(inflows, purchases, isExcluded, taken);
  const typings = new Map<string, Typing>();
  for (const t of inflows) {
    const match = matches.get(t.id);
    if (!match) continue;
    const { purchase } = match;
    const split = splitsOf.has(purchase.id);
    // Automation's category does not survive a split purchase, only the user's.
    const ownCategory = (split ? ["user"] : ["user", "rule", "agent"]).includes(
      t.categorySource ?? "",
    );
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
            inheritedExcluded: match.excluded,
          }),
    });
  }
  return typings;
}

/** Types every active transaction, keyed by id. */
export function typeTransactions(facts: Facts): Map<string, Typing> {
  checkFacts(facts);
  return typeRows(facts);
}

export function typeRows(
  facts: Facts,
  active = activeTransactions(facts.transactions),
): Map<string, Typing> {
  const recurring = recurringTransactionIds(facts.occurrences);
  const partner = new Map<string, string>();
  for (const { outId, inId } of pairRows(facts, active))
    partner.set(outId, inId).set(inId, outId);

  const accounts = indexById(facts.accounts, "account");
  const typings = new Map(
    active.map((t) => [
      t.id,
      baseTyping(t, accounts, recurring, partner.get(t.id)),
    ]),
  );

  const excludedGroups = new Set(
    facts.groups.filter((g) => g.excluded).map((g) => g.id),
  );
  const excludedCategories = new Set(
    facts.categories
      .filter((c) => c.excluded || excludedGroups.has(c.groupId))
      .map((c) => c.id),
  );
  const refunds = refundTypings(
    active.filter((t) => mayRefund(t, typings.get(t.id)!)),
    active.filter((t) => mayBeRefunded(t, typings.get(t.id)!)),
    splitsByParent(facts.splits),
    excludedCategories,
  );
  for (const [id, typing] of refunds) typings.set(id, typing);
  return typings;
}
