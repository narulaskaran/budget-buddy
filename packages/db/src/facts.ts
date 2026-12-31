// Ledger facts for the domain, read from the database.
import type {
  Account,
  BudgetBaseline,
  BudgetOverride,
  Category,
  CategoryGroup,
  Facts,
  Occurrence,
  Rollover,
  Split,
  Transaction,
} from "@budget-buddy/domain";
import type { Db } from "./database.ts";
import { PAYMENT } from "./payment-sql.ts";
import { chargeCategory } from "./recurring.ts";
import { coveredOccurrenceIds, storedScheduled } from "./scheduled.ts";

type Row = Record<string, unknown>;

const rows = (db: Db, sql: string) => db.prepare(sql).all() as Row[];

export function loadBudgetFacts(db: Db): Facts {
  return loadFacts(db, false);
}

export function loadFacts(db: Db, withTransactions = true): Facts {
  const accounts: Account[] = rows(db, "SELECT * FROM accounts").map((a) => ({
    id: String(a.id),
    kind: a.kind as Account["kind"],
    currency: String(a.currency),
    balanceCents: (a.balance_cents as number | null) ?? null,
  }));
  const transactions: Transaction[] = withTransactions
    ? rows(db, `SELECT t.*, ${PAYMENT} FROM transactions t`).map((t) => {
        const row: Transaction = {
          id: String(t.id),
          accountId: String(t.account_id),
          date: String(t.date),
          amountCents: Number(t.amount_cents),
          merchant: String(t.merchant),
          pending: Boolean(t.pending),
          categoryId: (t.category_id as string | null) ?? null,
          categorySource: t.category_source as Transaction["categorySource"],
          excluded: Boolean(t.excluded),
          voided: Boolean(t.voided),
          deleted: t.deleted_at !== null,
          spreadMonths: Number(t.spread_months) as Transaction["spreadMonths"],
        };
        if (t.payment) row.payment = t.payment as Transaction["payment"];
        if (t.plaid_primary) row.plaidPrimary = String(t.plaid_primary);
        if (t.plaid_detailed) row.plaidDetailed = String(t.plaid_detailed);
        if (t.user_type) row.userType = t.user_type as Transaction["userType"];
        if (t.rule_type) row.ruleType = t.rule_type as Transaction["ruleType"];
        if (t.pending_transaction_id)
          row.pendingTransactionId = String(t.pending_transaction_id);
        return row;
      })
    : [];
  const splits: Split[] = withTransactions
    ? rows(db, "SELECT * FROM transaction_splits WHERE deleted_at IS NULL").map(
        (s) => ({
          id: String(s.id),
          transactionId: String(s.transaction_id),
          categoryId: (s.category_id as string | null) ?? null,
          amountCents: Number(s.amount_cents),
          excluded: Boolean(s.excluded),
          flagged: Boolean(s.flagged),
          date: s.date as string | null,
        }),
      )
    : [];
  const covered = coveredOccurrenceIds(db);
  const occurrences: Occurrence[] = rows(
    db,
    `SELECT o.*, coalesce(r.amount_cents,0)>0 AS income,
      r.share_out_since IS NOT NULL AND o.amount_cents>0 AS left_out
     FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id
     WHERE o.deleted_at IS NULL`,
  )
    .filter((o) => !covered.has(String(o.id)))
    .map((o) => ({
      id: String(o.id),
      recurringId: String(o.recurring_id),
      dueDate: String(o.due_date),
      amountCents: Number(o.amount_cents),
      categoryId: (o.category_id as string | null) ?? null,
      skipped: o.status === "skipped",
      income: Boolean(o.income),
      leftOut: Boolean(o.left_out),
      matchedTransactionId: o.matched_transaction_id
        ? String(o.matched_transaction_id)
        : undefined,
    }));
  // A charge somebody knows is coming counts like a bill's payment, as its own.
  for (const s of storedScheduled(db))
    occurrences.push({
      id: s.id,
      recurringId: `scheduled:${s.id}`,
      dueDate: s.due_date,
      amountCents: s.amount_cents,
      // Without a category of its own, the bill's latest charge decides.
      categoryId:
        s.category_id ??
        (s.recurring_id ? chargeCategory(db, s.recurring_id) : null),
      skipped: s.status === "skipped",
      matchedTransactionId: s.matched_transaction_id ?? undefined,
    });
  const categories: Category[] = rows(
    db,
    "SELECT * FROM categories WHERE deleted_at IS NULL",
  ).map((c) => ({
    id: String(c.id),
    groupId: String(c.group_id),
    excluded: Boolean(c.excluded),
  }));
  const groups: CategoryGroup[] = rows(
    db,
    "SELECT * FROM category_groups WHERE deleted_at IS NULL",
  ).map((g) => ({
    id: String(g.id),
    excluded: Boolean(g.excluded),
  }));
  const liveCategories = new Set(categories.map((c) => c.id));
  const baselines: BudgetBaseline[] = rows(
    db,
    "SELECT * FROM budget_baselines WHERE deleted_at IS NULL",
  )
    .filter((b) => liveCategories.has(String(b.category_id)))
    .map((b) => ({
      categoryId: String(b.category_id),
      fromMonth: String(b.from_month),
      amountCents: Number(b.amount_cents),
    }));
  const overrides: BudgetOverride[] = rows(
    db,
    "SELECT * FROM budget_overrides WHERE deleted_at IS NULL",
  )
    .filter((o) => liveCategories.has(String(o.category_id)))
    .map((o) => ({
      categoryId: String(o.category_id),
      month: String(o.month),
      amountCents: Number(o.amount_cents),
    }));
  const rollovers: Rollover[] = rows(
    db,
    "SELECT id, rollover_start_month FROM categories WHERE deleted_at IS NULL AND rollover_start_month IS NOT NULL",
  ).map((c) => ({
    categoryId: String(c.id),
    startMonth: String(c.rollover_start_month),
  }));
  const settings = db
    .prepare(
      "SELECT average_months, budgeting_off, history_start_date, start_date FROM settings WHERE deleted_at IS NULL",
    )
    .get() as
    | {
        average_months: number;
        budgeting_off: number;
        history_start_date: string | null;
        start_date: string | null;
      }
    | undefined;
  const facts: Facts = {
    accounts,
    groups,
    categories,
    transactions,
    splits,
    baselines,
    overrides,
    rollovers,
    occurrences,
    averageWindow: settings?.average_months ?? 6,
    budgetingOff: Boolean(settings?.budgeting_off),
  };
  if (settings?.history_start_date)
    facts.historyStartDate = settings.history_start_date;
  if (settings?.start_date) facts.startDate = settings.start_date;
  return facts;
}
