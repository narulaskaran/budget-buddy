// Reads of v_ledger_lines, the view every total comes from. Money is integer
// cents. Totals count `counts_as_spending` lines and nothing else, which leaves
// out transfers, income, excluded lines and other currencies.
import type { LedgerLine } from "@budget-buddy/domain";
import type { Db } from "./database.ts";
import { UNANSWERED } from "./filters.ts";

/** A line of the view. Booleans are booleans, as in the domain's LedgerLine. */
export interface ViewLine extends LedgerLine {
  groupId: string | null;
  merchant: string;
  countsAsSpending: boolean;
  /** The whole transaction's amount and its own excluded mark. */
  bankAmountCents: number;
  transactionExcluded: boolean;
}

type Stmt = ReturnType<Db["prepare"]> & {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
};

const ledgerAllCache = new WeakMap<Db, Stmt>();
const ledgerMonthCache = new WeakMap<Db, Stmt>();
const monthTotalsCache = new WeakMap<Db, Stmt>();
const categoryTotalsCache = new WeakMap<Db, Stmt>();
const unansweredCache = new WeakMap<Db, Stmt>();

function cachedStmt(
  cache: WeakMap<Db, Stmt>,
  db: Db,
  sql: string,
  safeInts = false,
): Stmt {
  let stmt = cache.get(db);
  if (!stmt) {
    stmt = db.prepare(sql) as Stmt;
    if (safeInts) stmt.safeIntegers();
    cache.set(db, stmt);
  }
  return stmt;
}

const LEDGER_SELECT = `SELECT transaction_id transactionId, split_id splitId,
 account_id accountId, category_id categoryId, group_id groupId, type,
 merchant, amount_cents amountCents, budget_date budgetDate,
 cash_date cashDate, pending, excluded, recurring, needs_review needsReview,
 unanswered, is_foreign "foreign", counts_as_spending countsAsSpending,
 bank_amount_cents bankAmountCents, transaction_excluded transactionExcluded
 FROM v_ledger_lines`;

/** A malformed month would match no line, and a total of 0 looks like news. */
const checkMonth = (month: string) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw new Error(`Not a month: ${month}`);
};
// Date text compares as dates, so day 31 covers every month.
const monthRange = (month: string): [string, string] => {
  checkMonth(month);
  return [`${month}-01`, `${month}-31`];
};

/** All lines, or one budget month's, in the domain's order. */
export function ledgerRows(db: Db, month?: string): ViewLine[] {
  const rows = (
    month === undefined
      ? cachedStmt(
          ledgerAllCache,
          db,
          `${LEDGER_SELECT} ORDER BY budget_date, transaction_id, split_id`,
        ).all()
      : cachedStmt(
          ledgerMonthCache,
          db,
          `${LEDGER_SELECT} WHERE budget_date BETWEEN ? AND ? ORDER BY budget_date, transaction_id, split_id`,
        ).all(...monthRange(month))
  ) as ViewLine[];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    row.pending = Boolean(row.pending);
    row.excluded = Boolean(row.excluded);
    row.recurring = Boolean(row.recurring);
    row.needsReview = Boolean(row.needsReview);
    row.unanswered = Boolean(row.unanswered);
    row.foreign = Boolean(row.foreign);
    row.countsAsSpending = Boolean(row.countsAsSpending);
    row.transactionExcluded = Boolean(row.transactionExcluded);
  }
  return rows;
}

/** SQLite adds exactly; a JavaScript number may not hold the answer. */
export function exact(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n))
    throw new Error(`Total leaves the safe integer range: ${value}`);
  return n;
}

/** One pass over a contiguous window, including posted bills. */
export function comparisonSpend(db: Db, months: string[]) {
  if (!months.length) return 0;
  return exact(
    db
      .prepare(
        "SELECT -sum(amount_cents) FROM v_ledger_lines WHERE counts_as_spending=1 AND budget_date BETWEEN ? AND ?",
      )
      .safeIntegers()
      .pluck()
      .get(monthRange(months[0]!)[0], monthRange(months.at(-1)!)[1]),
  );
}

export interface MonthTotals {
  netSpendCents: number;
  nonRecurringSpendCents: number;
  recurringPaidCents: number;
  /** Spend for the pace chart up to and including `asOf`. */
  spentToDateCents: number;
}

export function monthTotals(
  db: Db,
  month: string,
  asOf: string,
  includeBills = false,
): MonthTotals {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(asOf))
    throw new Error(`Not a date: ${asOf}`);
  const row = cachedStmt(
    monthTotalsCache,
    db,
    `SELECT -sum(amount_cents) net,
 -sum(amount_cents) FILTER (WHERE recurring=0) other,
 -sum(amount_cents) FILTER (WHERE recurring=1) paid,
 -sum(amount_cents) FILTER (WHERE (? OR recurring=0) AND budget_date<=?) sofar
 FROM v_ledger_lines
 WHERE counts_as_spending=1 AND budget_date BETWEEN ? AND ?`,
    true,
  ).get(Number(includeBills), asOf, ...monthRange(month)) as Record<
    string,
    bigint | null
  >;
  return {
    netSpendCents: exact(row.net),
    nonRecurringSpendCents: exact(row.other),
    recurringPaidCents: exact(row.paid),
    spentToDateCents: exact(row.sofar),
  };
}

/** The net spend for the pace chart of each budget day of one month. */
export function dailySpend(
  db: Db,
  month: string,
  includeBills = false,
): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT budget_date day, -sum(amount_cents) spent FROM v_ledger_lines
 WHERE counts_as_spending=1 AND (? OR recurring=0) AND budget_date BETWEEN ? AND ?
 GROUP BY budget_date`,
    )
    .safeIntegers()
    .all(Number(includeBills), ...monthRange(month)) as {
    day: string;
    spent: bigint;
  }[];
  return new Map(rows.map((r) => [r.day, exact(r.spent)]));
}

/** Net spend by category for one budget month. Uncategorized is null. */
export function categoryTotals(
  db: Db,
  month: string,
): Map<string | null, number> {
  const rows = cachedStmt(
    categoryTotalsCache,
    db,
    `SELECT category_id, -sum(amount_cents) spent FROM v_ledger_lines
 WHERE counts_as_spending=1 AND budget_date BETWEEN ? AND ?
 GROUP BY category_id`,
    true,
  ).all(...monthRange(month)) as {
    category_id: string | null;
    spent: bigint;
  }[];
  return new Map(rows.map((r) => [r.category_id, exact(r.spent)]));
}

/** Net spend by budget month and category across an inclusive month range. */
export function monthlyCategoryTotals(
  db: Db,
  fromMonth: string,
  toMonth: string,
): Map<string, Map<string | null, number>> {
  const rows = db
    .prepare(
      `SELECT substr(budget_date,1,7) month, category_id, -sum(amount_cents) spent
 FROM v_ledger_lines
 WHERE counts_as_spending=1 AND budget_date BETWEEN ? AND ?
 GROUP BY month, category_id`,
    )
    .safeIntegers()
    .all(`${fromMonth}-01`, `${toMonth}-31`) as {
    month: string;
    category_id: string | null;
    spent: bigint;
  }[];
  const byMonth = new Map<string, Map<string | null, number>>();
  for (const row of rows) {
    let totals = byMonth.get(row.month);
    if (!totals) byMonth.set(row.month, (totals = new Map()));
    totals.set(row.category_id, exact(row.spent));
  }
  return byMonth;
}

/**
 * Transfers with no pair that nobody has explained: each once, at its bank
 * amount, both figures positive. Excluding the transaction answers it. Over all
 * time, or over the lines `where` picks from `v_ledger_lines l`.
 */
export function unansweredTotals(
  db: Db,
  where?: { sql: string; params: (string | number)[] },
): {
  outCents: number;
  inCents: number;
} {
  const sql = `SELECT -sum(cents) FILTER (WHERE cents<0) outgoing,
 sum(cents) FILTER (WHERE cents>0) incoming
 FROM (SELECT DISTINCT l.transaction_id, l.bank_amount_cents cents
 FROM v_ledger_lines l
 WHERE l.transaction_id IN
  (${UNANSWERED})${where ? ` AND ${where.sql}` : ""})`;
  const stmt = where
    ? db.prepare(sql).safeIntegers()
    : cachedStmt(unansweredCache, db, sql, true);
  const row = stmt.get(...(where?.params ?? [])) as Record<
    string,
    bigint | null
  >;
  return { outCents: exact(row.outgoing), inCents: exact(row.incoming) };
}
