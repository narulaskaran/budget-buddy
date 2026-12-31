import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
  check,
  type AnySQLiteColumn,
  type SQLiteColumnBuilderBase,
  type SQLiteColumn,
} from "drizzle-orm/sqlite-core";

const enums: Record<string, string[]> = {
  kind: [
    "checking",
    "savings",
    "cash",
    "credit",
    "loan",
    "investment",
    "property",
    "other",
  ],
  environment: ["mock", "sandbox", "production"],
  connection_state: [
    "active",
    "broken",
    "disconnected",
    "removed",
    "unresolved",
  ],
  link_state: ["open", "exchanging", "complete", "expired", "unresolved"],
  product: ["transactions", "investments"],
  category_source: ["user", "rule", "agent", "provider", "none"],
  merchant_source: ["user", "rule", "agent", "provider", "none"],
  type: ["regular", "income", "transfer"],
  user_type: ["regular", "income", "transfer"],
  rule_type: ["regular", "income", "transfer"],
  status: ["expected", "matched", "skipped", "overdue"],
  decision: ["suggested", "confirmed", "dismissed"],
  type_reason: [
    "user",
    "rule",
    "recurring",
    "card-payment",
    "loan-inflow",
    "transfer-pair",
    "refund",
    "income",
    "unpaired-transfer",
    "default",
  ],
  actor: ["user", "rule", "agent", "sync"],
  notes_source: ["user", "rule", "agent", "none"],
  excluded_source: ["user", "rule", "agent", "none"],
  reviewed_source: ["user", "rule", "agent", "none"],
  tag_source: ["user", "rule", "agent", "removed"],
  scope: ["read", "suggest", "write"],
};
const flag = (name: string) =>
  integer(name, { mode: "boolean" }).notNull().default(false);
const ref = (name: string, column: () => AnySQLiteColumn) =>
  text(name).references(column, { onDelete: "restrict" });
const id = () =>
  text("id")
    .primaryKey()
    .default(sql`(uuid7())`);
const sync = () => ({
  id: id(),
  syncSeq: integer("sync_seq").notNull().default(0),
  deletedAt: text("deleted_at"),
});
// Apply identical constraints to every column of a given convention.
function constraints(t: Record<string, SQLiteColumn>) {
  return Object.values(t).flatMap((c) => {
    const n = c.name;
    const col = sql.identifier(n);
    const values = enums[n];
    if (n === "quantity")
      return [
        check(
          "decimal_quantity",
          sql`quantity is null or (json_valid(quantity) and json_type(quantity) in ('integer','real') and quantity not glob '*[^0-9.-]*')`,
        ),
      ];
    const test =
      n === "id"
        ? sql`length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'`
        : values
          ? sql`${col} in (${sql.raw(values.map((v) => "'" + v + "'").join(","))})`
          : n.endsWith("_cents")
            ? sql`typeof(${col})='integer' and abs(${col})<=1000000000000`
            : n === "date" || n.endsWith("_date")
              ? sql`length(${col})=10 and date(${col},'+0 days') is ${col} and ${col}>='0001-01-01'`
              : n.endsWith("month")
                ? sql`length(${col})=7 and date(${col}||'-01') is (${col}||'-01') and ${col}>='0001-01'`
                : c.dataType === "boolean"
                  ? sql`${col} in (0,1)`
                  : n === "average_months"
                    ? sql`${col} in (3,6,12)`
                    : n === "spread_months"
                      ? sql`${col} in (1,3,6,12)`
                      : undefined;
    return test ? [check("valid_" + n, sql`${col} is null or (${test})`)] : [];
  });
}
function table<
  N extends string,
  C extends Record<string, SQLiteColumnBuilderBase>,
>(name: N, cols: C) {
  return sqliteTable(name, cols, (t) => constraints(t));
}
export const connections = table("connections", {
  ...sync(),
  environment: text("environment").notNull(),
  itemId: text("item_id"),
  institutionId: text("institution_id"),
  name: text(),
  state: text("connection_state").notNull().default("active"),
  error: text(),
  consentExpiresAt: text("consent_expires_at"),
});
const connection = () => ref("connection_id", () => connections.id);
export const slots = table("connection_slots", {
  id: id(),
  connectionId: connection().notNull().unique(),
  createdAt: text("created_at").notNull(),
});
export const sessions = sqliteTable(
  "link_sessions",
  {
    id: id(),
    connectionId: connection(),
    product: text().notNull(),
    state: text("link_state").notNull(),
    expiresAt: text("expires_at").notNull(),
    institutionId: text("institution_id"),
    accounts: text(),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("one_link")
      .on(sql`(1)`)
      .where(sql`link_state in ('open','exchanging')`),
  ],
);
export const cursors = table("sync_cursors", {
  id: id(),
  connectionId: connection().notNull().unique(),
  cursor: text(),
  revision: integer().notNull().default(0),
  lastSyncAt: text("last_sync_at"),
  historyComplete: flag("history_complete"),
});
export const accounts = sqliteTable(
  "accounts",
  {
    ...sync(),
    connectionId: connection(),
    providerId: text("provider_id"),
    kind: text().notNull(),
    name: text(),
    userName: text("user_name"),
    closedDate: text("closed_date"),
    creditLimitCents: integer("credit_limit_cents"),
    availableBalanceCents: integer("available_balance_cents"),
    mask: text(),
    currency: text().notNull().default("USD"),
    balanceCents: integer("balance_cents"),
    asOf: text("as_of"),
    hidden: flag("hidden"),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("account_provider")
      .on(t.connectionId, t.providerId)
      .where(sql`deleted_at is null`),
    check(
      "account_owner",
      sql`provider_id is null or connection_id is not null`,
    ),
  ],
);
const account = () => ref("account_id", () => accounts.id).notNull();
export const balances = sqliteTable(
  "balance_snapshots",
  {
    ...sync(),
    accountId: account(),
    date: text().notNull(),
    balanceCents: integer("balance_cents"),
    estimated: flag("estimated"),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("balance_day")
      .on(t.accountId, t.date)
      .where(sql`deleted_at is null`),
  ],
);
const provider = () => ({
  connectionId: connection().notNull(),
  providerId: text("provider_id").notNull(),
});
export const securities = sqliteTable(
  "securities",
  {
    ...sync(),
    ...provider(),
    name: text(),
    ticker: text(),
    currency: text(),
    cashEquivalent: flag("cash_equivalent"),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("security_provider")
      .on(t.connectionId, t.providerId)
      .where(sql`deleted_at is null`),
  ],
);
const position = () => ({
  accountId: account(),
  date: text().notNull(),
  securityId: ref("security_id", () => securities.id),
  quantity: text(),
  priceCents: integer("price_cents"),
});
export const holdings = sqliteTable(
  "holding_snapshots",
  {
    ...sync(),
    ...position(),
    valueCents: integer("value_cents"),
    costBasisCents: integer("cost_basis_cents"),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("cash_holding_day")
      .on(t.accountId, t.date)
      .where(sql`security_id is null and deleted_at is null`),
    uniqueIndex("holding_day")
      .on(t.accountId, t.date, t.securityId)
      .where(sql`deleted_at is null`),
  ],
);
const amount = () => integer("amount_cents").notNull();
export const investments = sqliteTable(
  "investment_transactions",
  {
    ...sync(),
    ...position(),
    ...provider(),
    amountCents: amount(),
    feesCents: integer("fees_cents"),
    action: text(),
    name: text(),
    subtype: text(),
    payload: text(),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("investment_provider")
      .on(t.connectionId, t.providerId)
      .where(sql`deleted_at is null`),
    index("investment_date").on(t.accountId, t.date),
  ],
);
export const providers = sqliteTable(
  "provider_transactions",
  {
    ...sync(),
    ...provider(),
    payload: text().notNull(),
    pendingProviderId: text("pending_provider_id"),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("transaction_provider")
      .on(t.connectionId, t.providerId)
      .where(sql`deleted_at is null`),
    index("provider_pending").on(t.connectionId, t.pendingProviderId),
  ],
);
const named = () => ({ ...sync(), name: text().notNull() });
const excluded = () => flag("excluded");
const appearance = () => ({
  emoji: text(),
  colour: text(),
  position: integer().notNull().default(0),
});
export const groups = table("category_groups", {
  ...named(),
  ...appearance(),
  excluded: excluded(),
  /** What its categories are for. A transaction's category is of its own type. */
  type: text().notNull().default("regular"),
});
export const categories = table("categories", {
  ...named(),
  ...appearance(),
  groupId: ref("group_id", () => groups.id).notNull(),
  excluded: excluded(),
  rolloverStartMonth: text("rollover_start_month"),
});
const category = () => ref("category_id", () => categories.id);
export const categoryKeys = sqliteTable(
  "category_provider_keys",
  {
    ...sync(),
    providerKey: text("provider_key").notNull(),
    categoryId: category().notNull(),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("category_key")
      .on(t.providerKey)
      .where(sql`deleted_at is null`),
  ],
);
export const groupKeys = sqliteTable(
  "group_provider_keys",
  {
    ...sync(),
    providerKey: text("provider_key").notNull(),
    groupId: ref("group_id", () => groups.id).notNull(),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("group_key")
      .on(t.providerKey)
      .where(sql`deleted_at is null`),
  ],
);
export const baselines = sqliteTable(
  "budget_baselines",
  {
    ...sync(),
    categoryId: category().notNull(),
    fromMonth: text("from_month").notNull(),
    amountCents: amount(),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("baseline_month")
      .on(t.categoryId, t.fromMonth)
      .where(sql`deleted_at is null`),
  ],
);
export const overrides = sqliteTable(
  "budget_overrides",
  {
    ...sync(),
    categoryId: category().notNull(),
    month: text().notNull(),
    amountCents: amount(),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("override_month")
      .on(t.categoryId, t.month)
      .where(sql`deleted_at is null`),
  ],
);
export const transactions = sqliteTable(
  "transactions",
  {
    ...sync(),
    accountId: account(),
    date: text().notNull(),
    amountCents: amount(),
    description: text().notNull().default(""),
    merchant: text().notNull(),
    merchantSource: text("merchant_source").notNull().default("provider"),
    notes: text(),
    pending: flag("pending"),
    categoryId: category(),
    categorySource: text("category_source").notNull().default("none"),
    plaidPrimary: text("plaid_primary"),
    plaidDetailed: text("plaid_detailed"),
    userType: text("user_type"),
    ruleType: text("rule_type"),
    type: text(),
    excluded: excluded(),
    voided: flag("voided"),
    spreadMonths: integer("spread_months").notNull().default(1),
    pendingTransactionId: ref(
      "pending_transaction_id",
      (): AnySQLiteColumn => transactions.id,
    ),
    refundOf: ref("refund_of", (): AnySQLiteColumn => transactions.id),
    needsReview: flag("needs_review"),
    pendingAsk: flag("pending_ask"),
    reviewed: flag("reviewed"),
    flags: text(),
    // Results of typing, written only by typing.ts.
    typeReason: text("type_reason"),
    // Who set the note and the two flags, so rules never undo a choice.
    notesSource: text("notes_source").notNull().default("none"),
    excludedSource: text("excluded_source").notNull().default("none"),
    reviewedSource: text("reviewed_source").notNull().default("none"),
    // The bank's merchant name, kept when another name replaces it.
    bankMerchant: text("bank_merchant"),
    // What a payment was for, from the payment app's email. The user's own note
    // stays in `notes`.
    bankNote: text("bank_note"),
    inheritsCategory: flag("inherits_category"),
    inheritedCategoryId: text("inherited_category_id"),
    inheritedExcluded: flag("inherited_excluded"),
    pairCandidate: flag("pair_candidate"),
    // Kept by triggers on transaction_splits, so that totals read only the
    // splits of the few rows that have them.
    hasSplits: flag("has_splits"),
  },
  (t) => [
    ...constraints(t),
    index("by_date").on(t.date),
    index("by_account").on(t.accountId, t.date),
    index("by_category").on(t.categoryId, t.date),
    index("by_merchant").on(t.merchant, t.date),
    index("review_queue").on(t.needsReview, t.reviewed, t.date),
    index("pending_link").on(t.pendingTransactionId),
    index("pending_posted")
      .on(t.pendingTransactionId)
      .where(
        sql`pending_transaction_id is not null and deleted_at is null and voided=0 and pending=0`,
      ),
    index("pair_amounts")
      .on(sql`abs(amount_cents)`, t.date)
      .where(sql`pair_candidate=1`),
    index("refunded")
      .on(t.refundOf)
      .where(sql`refund_of is not null`),
    index("spread_rows")
      .on(t.date)
      .where(sql`spread_months>1`),
    index("unanswered_rows")
      .on(t.id)
      .where(sql`type_reason='unpaired-transfer'`),
    index("split_rows")
      .on(t.date)
      .where(sql`has_splits=1`),
    index("inherited")
      .on(t.inheritedCategoryId)
      .where(sql`inherits_category=1`),
    index("asked")
      .on(t.reviewed)
      .where(sql`pending_ask=1`),
    index("posted_amounts")
      .on(t.accountId, t.date, t.amountCents)
      .where(sql`pending=0 and deleted_at is null and voided=0`),
  ],
);
const tx = (name = "transaction_id") => ref(name, () => transactions.id);
export const links = sqliteTable(
  "transaction_provider_links",
  {
    ...sync(),
    transactionId: tx().notNull(),
    providerTransactionId: ref(
      "provider_transaction_id",
      () => providers.id,
    ).notNull(),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("provider_link")
      .on(t.providerTransactionId)
      .where(sql`deleted_at is null`),
    index("linked").on(t.transactionId),
  ],
);
export const splits = sqliteTable(
  "transaction_splits",
  {
    ...sync(),
    transactionId: tx().notNull(),
    categoryId: category(),
    amountCents: amount(),
    flagged: flag("flagged"),
    excluded: excluded(),
    /** The day it counts on, when that isn't the transaction's. */
    date: text(),
    /** On splits the app made before payments had transactions of their own. */
    paymentId: text("payment_id"),
  },
  (t) => [
    ...constraints(t),
    index("parent").on(t.transactionId),
    index("split_category").on(t.categoryId),
  ],
);
export const pairs = table("transfer_pairs", {
  ...sync(),
  outId: tx("out_id").notNull(),
  inId: tx("in_id").notNull(),
  // Made by typing, and so typing's to remove. Otherwise someone linked it.
  derived: flag("derived"),
});
export const tags = table("tags", named());
export const transactionTags = sqliteTable(
  "transaction_tags",
  {
    ...sync(),
    transactionId: tx().notNull(),
    tagId: ref("tag_id", () => tags.id).notNull(),
    tagSource: text("tag_source").notNull().default("user"),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("tagged")
      .on(t.transactionId, t.tagId)
      .where(sql`deleted_at is null`),
    index("tag_removed")
      .on(t.transactionId)
      .where(sql`tag_source='removed'`),
  ],
);
export const recurrings = table("recurrings", {
  ...named(),
  merchant: text(),
  interval: text(),
  amountCents: integer("amount_cents"),
  expectedCreditCents: integer("expected_credit_cents"),
  /** Charges from this day on are split, with the share left out. */
  shareOutSince: text("share_out_since"),
  categoryId: category(),
  decision: text(),
  priceChanged: flag("price_changed"),
  anchorDay: integer("anchor_day"),
  anchorDay2: integer("anchor_day2"),
  anchorDate: text("anchor_date"),
  amountVaries: flag("amount_varies"),
  nextDate: text("next_date"),
});
export const occurrences = sqliteTable(
  "recurring_occurrences",
  {
    ...sync(),
    recurringId: ref("recurring_id", () => recurrings.id).notNull(),
    dueDate: text("due_date").notNull(),
    amountCents: amount(),
    categoryId: category(),
    status: text().notNull().default("expected"),
    matchedTransactionId: tx("matched_transaction_id"),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("one_match")
      .on(t.matchedTransactionId)
      .where(sql`deleted_at is null`),
    index("due").on(t.dueDate),
    index("by_bill")
      .on(t.recurringId, t.dueDate)
      .where(sql`deleted_at is null`),
  ],
);
/**
 * A charge somebody knows is coming, with its amount and the day the bank will
 * take it: an emailed utility bill, say. It is expected like a bill's
 * occurrence until a transaction is matched to it, and missed if none comes.
 * Stored `status` is expected, matched or skipped (taken back); overdue is read
 * from the dates.
 */
export const scheduledCharges = sqliteTable(
  "scheduled_charges",
  {
    ...sync(),
    merchant: text().notNull(),
    /** Negative: money going out. */
    amountCents: amount(),
    dueDate: text("due_date").notNull(),
    accountId: ref("account_id", () => accounts.id),
    categoryId: category(),
    /** The bill this is the charge of: it stands in for that bill's estimate. */
    recurringId: ref("recurring_id", () => recurrings.id),
    note: text(),
    status: text().notNull().default("expected"),
    matchedTransactionId: tx("matched_transaction_id"),
  },
  (t) => [
    ...constraints(t),
    uniqueIndex("one_scheduled_match")
      .on(t.matchedTransactionId)
      .where(sql`deleted_at is null`),
    index("scheduled_due").on(t.dueDate),
  ],
);
export const rules = table("rules", {
  ...named(),
  priority: integer().notNull(),
  conditions: text().notNull(),
  actions: text().notNull(),
  stop: flag("stop"),
  enabled: integer({ mode: "boolean" }).notNull().default(true),
  offReason: text("off_reason"),
});
export const suggestions = sqliteTable(
  "ai_suggestions",
  {
    ...sync(),
    transactionId: tx().notNull(),
    categoryId: category(),
    decision: text().notNull().default("suggested"),
    reason: text(),
    /** The agent that suggested it: a row of `mcp_tokens`. */
    agentId: text("agent_id"),
  },
  (t) => [
    ...constraints(t),
    index("suggestion_transaction").on(t.transactionId),
  ],
);
export const views = table("saved_views", {
  ...named(),
  /** The whole question and how to show it, as JSON, not only its filters. */
  config: text("filters").notNull(),
});
export const dashboards = table("dashboards", named());
export const widgets = table("dashboard_widgets", {
  ...sync(),
  dashboardId: ref("dashboard_id", () => dashboards.id).notNull(),
  position: integer().notNull(),
  config: text().notNull(),
});
export const settings = sqliteTable(
  "settings",
  {
    ...sync(),
    epoch: text()
      .notNull()
      .default(sql`(uuid7())`),
    averageMonths: integer("average_months").notNull().default(6),
    budgetingOff: flag("budgeting_off"),
    historyStartDate: text("history_start_date"),
    startDate: text("start_date"),
    keyConfirmed: flag("key_confirmed"),
  },
  (t) => [...constraints(t), uniqueIndex("singleton").on(sql`(1)`)],
);
export const batches = sqliteTable(
  "audit_batches",
  {
    id: id(),
    actor: text().notNull(),
    actorId: text("actor_id"),
    createdAt: text("created_at").notNull(),
    /** The batch this one took back. */
    undoes: text(),
  },
  (t) => [
    ...constraints(t),
    index("undone")
      .on(t.undoes)
      .where(sql`undoes is not null`),
  ],
);
export const audit = sqliteTable(
  "audit_log",
  {
    id: id(),
    batchId: ref("batch_id", () => batches.id).notNull(),
    actor: text().notNull(),
    entity: text().notNull(),
    rowId: text("row_id").notNull(),
    field: text().notNull(),
    before: text().notNull(),
    after: text().notNull(),
  },
  (t) => [
    ...constraints(t),
    index("by_batch").on(t.batchId),
    index("by_field").on(t.entity, t.rowId, t.field),
  ],
);
export const clock = sqliteTable("sync_clock", {
  seq: integer().notNull(),
  writing: integer().notNull().default(0),
  /** Set only while sync writes the description the bank changed. */
  bank: integer().notNull().default(0),
});
