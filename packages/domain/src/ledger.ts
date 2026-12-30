// Ledger lines: the one analytical view every total is computed from.
import { addMonths, firstDay, monthOf } from "./dates.ts";
import { compare, indexById } from "./order.ts";
import { reconcileSplits, splitsByParent, spreadAmount } from "./splits.ts";
import {
  activeTransactions,
  recurringTransactionIds,
  typeRows,
} from "./typing.ts";
import type { Typing } from "./typing.ts";
import { checkFacts } from "./validate.ts";
import type { Facts, Transaction, TransactionType } from "./types.ts";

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
  !line.pending && line.type === "regular" && !line.excluded && !line.foreign;

/** Ordered by budget date, transaction and split. */
export function ledgerLines(facts: Facts): LedgerLine[] {
  checkFacts(facts);
  const active = activeTransactions(facts.transactions);
  return buildLines(facts, active, typeRows(facts, active));
}

export function buildLines(
  facts: Facts,
  active: readonly Transaction[],
  typings: ReadonlyMap<string, Typing>,
): LedgerLine[] {
  const accounts = indexById(facts.accounts, "account");
  const excluded = excludedCategoryIds(facts);
  const billed = recurringTransactionIds(facts.occurrences);
  // A credit can reach the bank among other money. Only its own part is it.
  const credits = new Map(
    facts.occurrences.flatMap((o) =>
      o.amountCents > 0 && !o.skipped && !o.income && o.matchedTransactionId
        ? [[o.matchedTransactionId, o.categoryId] as const]
        : [],
    ),
  );

  const splitsOf = splitsByParent(facts.splits);
  // Filled in transaction and split order, so only the dates need sorting.
  const byDate = new Map<string, LedgerLine[]>();

  for (const t of active) {
    if (facts.startDate !== undefined && t.date < facts.startDate) continue;
    const account = accounts.get(t.accountId);
    const typing = typings.get(t.id);
    if (!account || !typing)
      throw new Error(`Transaction ${t.id} has no known account`);
    const own = splitsOf.get(t.id);
    const splits = own ? reconcileSplits(t, own) : [];
    const inherited = typing.inheritedCategoryId;
    const parts = splits.length
      ? splits.sort((a, b) => compare(a.id, b.id))
      : [
          {
            id: null,
            categoryId: inherited === undefined ? t.categoryId : inherited,
            amountCents: t.amountCents,
            excluded: false,
            flagged: false,
            date: null,
          },
        ];

    for (const part of parts) {
      const day0 = part.date ?? t.date;
      const amounts = spreadAmount(part.amountCents, t.spreadMonths ?? 1);
      amounts.forEach((amountCents, i) => {
        const line: LedgerLine = {
          transactionId: t.id,
          splitId: part.id,
          accountId: t.accountId,
          categoryId: part.categoryId,
          type: typing.type,
          amountCents,
          budgetDate: i === 0 ? day0 : firstDay(addMonths(monthOf(day0), i)),
          cashDate: t.date,
          pending: t.pending,
          excluded: Boolean(
            t.excluded ||
            part.excluded ||
            typing.inheritedExcluded ||
            (part.categoryId !== null && excluded.has(part.categoryId)),
          ),
          foreign: account.currency !== CURRENCY,
          recurring:
            billed.has(t.id) &&
            (part.id === null ||
              !credits.has(t.id) ||
              credits.get(t.id) === part.categoryId),
          needsReview: typing.needsReview || Boolean(part.flagged),
          unanswered: typing.reason === "unpaired-transfer",
        };
        const day = byDate.get(line.budgetDate);
        if (day) day.push(line);
        else byDate.set(line.budgetDate, [line]);
      });
    }
  }

  return [...byDate.keys()].sort(compare).flatMap((date) => byDate.get(date)!);
}
