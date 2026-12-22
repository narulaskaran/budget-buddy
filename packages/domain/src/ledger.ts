// Ledger lines: the one analytical view every total is computed from.
import { addMonths, firstDay, monthOf } from "./dates.ts";
import { compare, indexById } from "./order.ts";
import { reconcileSplits, spreadAmount } from "./splits.ts";
import {
  activeTransactions,
  recurringTransactionIds,
  typeTransactions,
} from "./typing.ts";
import type { Facts, TransactionType } from "./types.ts";

export interface LedgerLine {
  transactionId: string;
  splitId: string | null;
  accountId: string;
  categoryId: string | null;
  type: TransactionType;
  amountCents: number;
  /** Honours spreading: the bank date, then the 1st of each following month. */
  budgetDate: string;
  cashDate: string;
  pending: boolean;
  /** Excluded by the transaction, split, category or group. Still listed. */
  excluded: boolean;
  /** Not in USD: listed, but left out of totals. */
  foreign: boolean;
  recurring: boolean;
  needsReview: boolean;
  /** A transfer with no pair that nobody has explained yet. */
  unanswered: boolean;
}

export const CURRENCY = "USD";

export function excludedCategoryIds(
  facts: Pick<Facts, "categories" | "groups">,
): Set<string> {
  const groups = new Set(
    facts.groups.filter((g) => g.excluded).map((g) => g.id),
  );
  return new Set(
    facts.categories
      .filter((c) => c.excluded || groups.has(c.groupId))
      .map((c) => c.id),
  );
}

/** True when the line belongs in spending totals. */
export const isSpend = (line: LedgerLine): boolean =>
  line.type === "regular" && !line.excluded && !line.foreign;

/** Ordered by budget date, transaction and split. */
export function ledgerLines(facts: Facts): LedgerLine[] {
  const accounts = indexById(facts.accounts, "account");
  indexById(facts.splits, "split");
  const typings = typeTransactions(facts);
  const excluded = excludedCategoryIds(facts);
  const recurring = recurringTransactionIds(facts.occurrences);

  const lines = activeTransactions(facts.transactions).flatMap((t) => {
    const account = accounts.get(t.accountId);
    const typing = typings.get(t.id);
    if (!account || !typing)
      throw new Error(`Transaction ${t.id} has no known account`);
    const splits = reconcileSplits(t, facts.splits);
    const own = typing.inheritedCategoryId;
    const parts = splits.length
      ? splits
      : [
          {
            id: null,
            categoryId: own === undefined ? t.categoryId : own,
            amountCents: t.amountCents,
            excluded: false,
            flagged: false,
          },
        ];

    return parts.flatMap((part) =>
      spreadAmount(part.amountCents, t.spreadMonths ?? 1).map(
        (amountCents, i): LedgerLine => ({
          transactionId: t.id,
          splitId: part.id,
          accountId: t.accountId,
          categoryId: part.categoryId,
          type: typing.type,
          amountCents,
          budgetDate:
            i === 0 ? t.date : firstDay(addMonths(monthOf(t.date), i)),
          cashDate: t.date,
          pending: t.pending,
          excluded: Boolean(
            t.excluded ||
            part.excluded ||
            typing.inheritedExcluded ||
            (part.categoryId !== null && excluded.has(part.categoryId)),
          ),
          foreign: account.currency !== CURRENCY,
          recurring: recurring.has(t.id),
          needsReview: typing.needsReview || Boolean(part.flagged),
          unanswered: typing.reason === "unpaired-transfer",
        }),
      ),
    );
  });

  return lines.sort(
    (a, b) =>
      compare(a.budgetDate, b.budgetDate) ||
      compare(a.transactionId, b.transactionId) ||
      compare(a.splitId ?? "", b.splitId ?? ""),
  );
}
