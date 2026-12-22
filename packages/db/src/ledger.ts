// Reads of v_ledger_lines, the view every total comes from. Money is integer
// cents. Totals count `counts_as_spending` lines and nothing else, which leaves
// out transfers, income, excluded lines and other currencies.
import type { LedgerLine } from "@budget-buddy/domain";
import type { Db } from "./database.ts";

/** A line of the view. Booleans are booleans, as in the domain's LedgerLine. */
export interface ViewLine extends LedgerLine {
  groupId: string | null;
  merchant: string;
  countsAsSpending: boolean;
  /** The whole transaction's amount and its own excluded mark. */
  bankAmountCents: number;
  transactionExcluded: boolean;
}

const FLAGS = [
  "pending",
  "excluded",
  "recurring",
  "needsReview",
  "unanswered",
  "foreign",
  "countsAsSpending",
  "transactionExcluded",
] as const;

// Date text compares as dates, so day 31 covers every month.
const monthRange = (month: string): [string, string] => [
  `${month}-01`,
  `${month}-31`,
];

/** All lines, or one budget month's, in the domain's order. */
export function ledgerRows(db: Db, month?: string): ViewLine[] {
  const rows = db
    .prepare(
      `SELECT transaction_id transactionId, split_id splitId,
 account_id accountId, category_id categoryId, group_id groupId, type,
 merchant, amount_cents amountCents, budget_date budgetDate,
 cash_date cashDate, pending, excluded, recurring, needs_review needsReview,
 unanswered, is_foreign "foreign", counts_as_spending countsAsSpending,
 bank_amount_cents bankAmountCents, transaction_excluded transactionExcluded
 FROM v_ledger_lines ${month === undefined ? "" : "WHERE budget_date BETWEEN ? AND ?"}
 ORDER BY budget_date, transaction_id, split_id`,
    )
    .all(...(month === undefined ? [] : monthRange(month))) as ViewLine[];
  for (const row of rows) for (const f of FLAGS) row[f] = Boolean(row[f]);
  return rows;
}

/** SQLite adds exactly; a JavaScript number may not hold the answer. */
function exact(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n))
    throw new Error(`Total leaves the safe integer range: ${value}`);
  return n;
}

export interface MonthTotals {
  netSpendCents: number;
  nonRecurringSpendCents: number;
  recurringPaidCents: number;
  /** Non-recurring spend up to and including `asOf`. */
  spentToDateCents: number;
}

export function monthTotals(db: Db, month: string, asOf: string): MonthTotals {
  const row = db
    .prepare(
      `SELECT -sum(amount_cents) net,
 -sum(amount_cents) FILTER (WHERE recurring=0) other,
 -sum(amount_cents) FILTER (WHERE recurring=1) paid,
 -sum(amount_cents) FILTER (WHERE recurring=0 AND budget_date<=?) sofar
 FROM v_ledger_lines
 WHERE counts_as_spending=1 AND budget_date BETWEEN ? AND ?`,
    )
    .safeIntegers()
    .get(asOf, ...monthRange(month)) as Record<string, bigint | null>;
  return {
    netSpendCents: exact(row.net),
    nonRecurringSpendCents: exact(row.other),
    recurringPaidCents: exact(row.paid),
    spentToDateCents: exact(row.sofar),
  };
}

/** Net spend by category for one budget month. Uncategorised is null. */
export function categoryTotals(
  db: Db,
  month: string,
): Map<string | null, number> {
  const rows = db
    .prepare(
      `SELECT category_id, -sum(amount_cents) spent FROM v_ledger_lines
 WHERE counts_as_spending=1 AND budget_date BETWEEN ? AND ?
 GROUP BY category_id`,
    )
    .safeIntegers()
    .all(...monthRange(month)) as {
    category_id: string | null;
    spent: bigint;
  }[];
  return new Map(rows.map((r) => [r.category_id, exact(r.spent)]));
}

/**
 * Transfers with no pair that nobody has explained, over all time: each once, at
 * its bank amount, both figures positive. Excluding the transaction answers it.
 */
export function unansweredTotals(db: Db): {
  outCents: number;
  inCents: number;
} {
  const row = db
    .prepare(
      `SELECT -sum(cents) FILTER (WHERE cents<0) outgoing,
 sum(cents) FILTER (WHERE cents>0) incoming
 FROM (SELECT DISTINCT transaction_id, bank_amount_cents cents
 FROM v_ledger_lines
 WHERE transaction_id IN
  (SELECT id FROM transactions WHERE type_reason='unpaired-transfer')
 AND transaction_excluded=0 AND is_foreign=0)`,
    )
    .safeIntegers()
    .get() as Record<string, bigint | null>;
  return { outCents: exact(row.outgoing), inCents: exact(row.incoming) };
}
