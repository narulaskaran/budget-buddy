// Month summary from compact ledger sums. Typing already lives in the view;
// the domain still does the budget, rollover, pace and average arithmetic.
import {
  addMonths,
  daysInMonth,
  monthOf,
  type Facts,
  type LedgerLine,
  type MonthSummary,
  type Occurrence,
} from "@budget-buddy/domain";
import {
  categoryBudget,
  completeFrom,
  daysLeft,
  expectedBack,
  expectedByCategory,
  paced,
} from "../../domain/src/budget.ts";
import { excludedCategoryIds } from "../../domain/src/ledger.ts";
import { total } from "../../domain/src/money.ts";
import { byId, compare } from "../../domain/src/order.ts";
import type { Db } from "./database.ts";
import { loadBudgetFacts } from "./facts.ts";
import { SHOWN, STARTED, VISIBLE } from "./filters.ts";
import { monthTotals, unansweredTotals } from "./ledger.ts";
import { chargeCategory, endedBills } from "./recurring.ts";

const dayOfMonth = (date: string) => Number(date.slice(8, 10));
const lineCache = new WeakMap<
  Db,
  { seq: number; from: string; to: string; lines: LedgerLine[] }
>();

function clockSeq(db: Db) {
  return Number(db.prepare("SELECT seq FROM sync_clock").pluck().get() ?? 0);
}

function exact(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n))
    throw new Error(`Total leaves the safe integer range: ${value}`);
  return n;
}

function earliestMonth(facts: Facts, month: string, asOf: string) {
  let first = month;
  for (const r of facts.rollovers)
    if (r.startMonth < first) first = r.startMonth;
  const current = monthOf(asOf);
  const anchor = month < current ? month : current;
  const back = addMonths(anchor, -3);
  if (back < first) first = back;
  return first;
}

/**
 * One synthetic spend line per category and month, amount = −net spend, with
 * another for its bills.
 */
function monthlyLines(
  db: Db,
  fromMonth: string,
  toMonth: string,
  useCache: boolean,
): LedgerLine[] {
  const seq = clockSeq(db);
  const hit = useCache ? lineCache.get(db) : undefined;
  if (hit && hit.seq === seq && hit.from <= fromMonth && hit.to >= toMonth)
    return hit.lines.filter((line) => {
      const month = line.budgetDate.slice(0, 7);
      return month >= fromMonth && month <= toMonth;
    });
  const rows = db
    .prepare(
      `SELECT category_id, substr(budget_date,1,7) AS month,
              recurring, -sum(amount_cents) AS spent
       FROM v_ledger_lines
       WHERE counts_as_spending=1 AND budget_date BETWEEN ? AND ?
       GROUP BY category_id, month, recurring`,
    )
    .safeIntegers()
    .all(`${fromMonth}-01`, `${toMonth}-31`) as {
    category_id: string | null;
    month: string;
    recurring: bigint;
    spent: bigint;
  }[];
  const lines = rows.map((row, i) => ({
    transactionId: `sum-${i}`,
    splitId: null,
    accountId: "sum",
    categoryId: row.category_id,
    type: "regular" as const,
    amountCents: -exact(row.spent),
    budgetDate: `${row.month}-15`,
    cashDate: `${row.month}-15`,
    pending: false,
    excluded: false,
    foreign: false,
    recurring: row.recurring === 1n,
    needsReview: false,
    unanswered: false,
  }));
  if (useCache) lineCache.set(db, { seq, from: fromMonth, to: toMonth, lines });
  return lines;
}

function transactionPresent(db: Db, id: string) {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM transactions t
         WHERE t.id=? AND t.deleted_at IS NULL AND t.voided=0
         AND NOT (t.pending=1 AND EXISTS(
           SELECT 1 FROM transactions p
           WHERE p.pending_transaction_id=t.id AND p.deleted_at IS NULL
             AND p.voided=0 AND p.pending=0))`,
      )
      .get(id),
  );
}

const first = (db: Db, where: string) =>
  (db
    .prepare(`SELECT min(t.date) FROM transactions t WHERE ${where}`)
    .pluck()
    .get() as string | null) ?? undefined;

/** The date of the first transaction that shows. */
export const firstDate = (db: Db) => first(db, SHOWN);

/** Where the bank history starts, start date or not. */
export const historyFrom = (db: Db, facts: Facts) =>
  facts.historyStartDate ?? first(db, VISIBLE);

/** From when a month counts as complete. */
export const wholeFrom = (db: Db, facts: Facts) =>
  completeFrom(facts, historyFrom(db, facts));

export function summarizeMonth(
  db: Db,
  options: { asOf: string; month?: string },
): MonthSummary {
  const cacheOk = !db.inTransaction;
  if (cacheOk)
    return db.transaction(() => readSummary(db, options, true))().summary;
  return readSummary(db, options, false).summary;
}

/**
 * The summary and its pace line for any day of the month. Call it inside a read
 * transaction that has written nothing: it shares the line cache.
 */
export function summarizeWithPace(
  db: Db,
  options: { asOf: string; month?: string },
) {
  return readSummary(db, options, true);
}

function readSummary(
  db: Db,
  options: { asOf: string; month?: string },
  useCache: boolean,
): { summary: MonthSummary; paceAt: (day: number) => number | null } {
  const facts = loadBudgetFacts(db);
  const { asOf } = options;
  const currentMonth = monthOf(asOf);
  const month = options.month ?? currentMonth;
  const days = daysInMonth(month);
  const day =
    month === currentMonth ? dayOfMonth(asOf) : month < currentMonth ? days : 0;

  const totals = monthTotals(db, month, asOf);
  const excluded = excludedCategoryIds(facts);
  const previousMonth = addMonths(month, -1);
  const ended = endedBills(db, asOf);
  const expected: Occurrence[] = [];
  for (const o of byId(facts.occurrences)) {
    const due = monthOf(o.dueDate);
    const carried =
      o.amountCents < 0 && month <= currentMonth && due === previousMonth;
    if (due !== month && !carried) continue;
    if (o.income || o.skipped) continue;
    if (o.categoryId !== null && excluded.has(o.categoryId)) continue;
    if (
      o.matchedTransactionId !== undefined &&
      transactionPresent(db, o.matchedTransactionId)
    )
      continue;
    if (ended(o.recurringId)) continue;
    expected.push(o);
  }
  const recurringExpected = total(expected.map((o) => -o.amountCents));

  const lines = monthlyLines(
    db,
    earliestMonth(facts, month, asOf),
    month,
    useCache,
  );
  const byCategoryLines = new Map<string, LedgerLine[]>();
  for (const line of lines) {
    if (!line.categoryId) continue;
    const list = byCategoryLines.get(line.categoryId) ?? [];
    list.push(line);
    byCategoryLines.set(line.categoryId, list);
  }
  const counted = byId(facts.categories).filter((c) => !excluded.has(c.id));
  // A month that is over is what was spent in it.
  const coming = expectedByCategory(
    month < currentMonth ? [] : expected,
    (recurringId) => chargeCategory(db, recurringId),
  );
  const categories = counted.map((c) =>
    categoryBudget(
      facts,
      byCategoryLines.get(c.id) ?? [],
      c.id,
      month,
      coming.get(c.id),
    ),
  );
  const mode =
    !facts.budgetingOff && categories.some((c) => c.budgeted)
      ? "budget"
      : "no-budget";
  const budget =
    mode === "budget" ? total(categories.map((c) => c.effectiveCents)) : null;
  const budgeted = new Set(
    categories.filter((c) => c.budgeted).map((c) => c.categoryId),
  );

  const historyStart = wholeFrom(db, facts);
  const averageMonths: string[] = [];
  if (mode === "no-budget" && historyStart !== undefined) {
    for (let back = 1; back <= 3; back += 1) {
      const m = addMonths(month < currentMonth ? month : currentMonth, -back);
      if (`${m}-01` >= historyStart) averageMonths.unshift(m);
    }
  }
  const compared = total(
    averageMonths.map(
      (m) => monthTotals(db, m, `${m}-31`).nonRecurringSpendCents,
    ),
  );
  const count = averageMonths.length;
  const average = count ? Math.floor(compared / count) : null;
  const unanswered = unansweredTotals(db);
  const unbudgeted = lines
    .filter(
      (line) =>
        line.budgetDate.startsWith(month) &&
        (line.categoryId === null || !budgeted.has(line.categoryId)),
    )
    .map((line) => -line.amountCents);

  const paceBase =
    budget === null
      ? null
      : total([budget, -totals.recurringPaidCents, -recurringExpected]);
  const paceAt = (d: number) =>
    paceBase !== null
      ? paced(paceBase, d, days)
      : count
        ? paced(compared, d, count * days)
        : null;

  const summary: MonthSummary = {
    month,
    day,
    daysInMonth: days,
    daysLeft: daysLeft(month, asOf),
    mode,
    netSpendCents: totals.netSpendCents,
    nonRecurringSpendCents: totals.nonRecurringSpendCents,
    spentToDateCents: totals.spentToDateCents,
    recurringPaidCents: totals.recurringPaidCents,
    recurringExpectedCents: recurringExpected,
    expectedBackCents: expectedBack(expected),
    earlierSpendCents: totals.earlierSpendCents,
    billsCents: total([totals.recurringPaidCents, recurringExpected]),
    budgetCents: budget,
    freeToSpendCents:
      budget === null
        ? null
        : total([
            budget,
            -totals.nonRecurringSpendCents,
            -totals.recurringPaidCents,
            -recurringExpected,
          ]),
    paceCeilingCents: budget === null ? null : paceAt(day),
    unbudgetedSpendCents: total(unbudgeted),
    unansweredOutCents: unanswered.outCents,
    unansweredInCents: unanswered.inCents,
    categories,
    averageCents: average,
    averagePaceCents: budget === null ? paceAt(day) : null,
    averageMonths,
    foreignAccountIds: (
      db
        .prepare(
          `SELECT id FROM accounts
           WHERE currency<>'USD' AND EXISTS(
             SELECT 1 FROM transactions t
             WHERE t.account_id=accounts.id AND t.deleted_at IS NULL AND t.voided=0
             AND ${STARTED})`,
        )
        .pluck()
        .all() as string[]
    ).sort(compare),
  };
  return { summary, paceAt };
}
