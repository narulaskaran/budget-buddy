// Transaction reads and writes. Totals come from v_ledger_lines, never from
// summing the transactions table, so splits and spreading count once.
import { randomUUIDv7 } from "node:crypto";
import { splitError, type Split } from "@budget-buddy/domain";
import { skipWords } from "./activity.ts";
import { edit, undo, type Actor, type Mutation } from "./audit.ts";
import {
  categoryTypes,
  fits,
  misfit,
  type CategoryTypes,
} from "./category-types.ts";
import { linePayment, type LinePayment } from "./payments.ts";
import { ruleChanges, type Cleared } from "./rules.ts";
import { retype } from "./typing.ts";
import { decodeCursor, takePage } from "./cursor.ts";
import type { Db } from "./database.ts";
import { write } from "./database.ts";
import {
  SHOWN,
  VISIBLE,
  filterNeedsLines,
  filterSql,
  filterText,
  transactionFilterSql,
  type Filter,
} from "./filters.ts";
import { splitState } from "./split-store.ts";
import { suggestionsFor, type Suggestion } from "./suggestions.ts";
import { tagsFor, type TagRow } from "./tags.ts";

export class TransactionError extends Error {
  status: number;
  field?: string;
  constructor(status: number, message: string, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export type TransactionListItem = {
  id: string;
  date: string;
  amountCents: number;
  merchant: string;
  description: string;
  accountId: string;
  currency: string;
  categoryId: string | null;
  categorySource: string;
  type: string | null;
  pending: boolean;
  excluded: boolean;
  needsReview: boolean;
  reviewed: boolean;
  notes: string | null;
  /** What a payment was for, from the payment app's email. */
  bankNote: string | null;
  spreadMonths: number;
  tags: TagRow[];
  /** Why the row has its type: `refund`, `unpaired-transfer`, and so on. */
  typeReason: string | null;
  splits: { categoryId: string | null; amountCents: number }[];
  /** Matched to a recurring bill. */
  recurring: boolean;
};

export type TransactionTotals = {
  count: number;
  moneyInCents: number;
  moneyOutCents: number;
  netCents: number;
  netSpendCents: number;
  foreignCount: number;
};

const LIST_COLUMNS = `SELECT t.id, t.date, t.amount_cents AS amountCents, t.merchant,
 t.description, t.account_id AS accountId, a.currency, t.category_id AS categoryId,
 t.category_source AS categorySource, t.type, t.pending, t.excluded,
 t.needs_review AS needsReview, t.reviewed, t.notes, t.bank_note AS bankNote, t.spread_months AS spreadMonths,
 t.type_reason AS typeReason,
 (EXISTS(SELECT 1 FROM recurring_occurrences o WHERE o.matched_transaction_id=t.id
  AND o.deleted_at IS NULL AND o.status<>'skipped')
  OR EXISTS(SELECT 1 FROM scheduled_charges sc WHERE sc.matched_transaction_id=t.id
  AND sc.deleted_at IS NULL AND sc.status='matched')) AS recurring
 FROM transactions t JOIN accounts a ON a.id=t.account_id`;

/** Same key as the recent_transactions_by_status index, including shortened MCP pages. */
export function transactionPageKey(row: TransactionListItem) {
  return Number(row.pending) + row.date;
}

export function listTransactionsSql(filter: Filter, cursor: boolean) {
  const after = cursor
    ? " AND (t.pending || t.date) <= ? AND ((t.pending || t.date) < ? OR t.id > ?)"
    : "";
  if (filterNeedsLines(filter)) {
    const where = filterSql(filter);
    return {
      sql:
        LIST_COLUMNS +
        " WHERE t.deleted_at IS NULL AND t.voided=0 AND t.id IN (SELECT l.transaction_id FROM v_ledger_lines l WHERE " +
        where.sql +
        ")" +
        after +
        " ORDER BY (t.pending || t.date) DESC, t.id ASC LIMIT ?",
      params: where.params,
    };
  }
  const where = transactionFilterSql(filter);
  return {
    sql:
      LIST_COLUMNS +
      " WHERE " +
      where.sql +
      after +
      " ORDER BY (t.pending || t.date) DESC, t.id ASC LIMIT ?",
    params: where.params,
  };
}

function matched(filter: Filter) {
  return filterSql(filter);
}

export function listTransactions(
  db: Db,
  filter: Filter,
  page: { cursor?: string; limit: number },
) {
  const cursor = decodeCursor(page.cursor, "string");
  const query = listTransactionsSql(filter, Boolean(cursor));
  const cursorParams = cursor ? [cursor.key, cursor.key, cursor.id] : [];
  const rows = db
    .prepare(query.sql)
    .all(...query.params, ...cursorParams, page.limit + 1) as Record<
    string,
    unknown
  >[];
  const items = rows.map(asListItem);
  const tags = tagsFor(
    db,
    items.map((row) => row.id),
  );
  const splits = splitsFor(
    db,
    items.map((row) => row.id),
  );
  for (const item of items) {
    item.tags = tags.get(item.id) ?? [];
    item.splits = splits.get(item.id) ?? [];
  }
  return takePage(items, page.limit, transactionPageKey);
}

export function transactionTotals(db: Db, filter: Filter): TransactionTotals {
  const where = matched(filter);
  const unfiltered = filterText(filter) === "";
  const counts = unfiltered
    ? (db
        .prepare(
          `SELECT count(*) AS count,
 sum(CASE WHEN a.currency<>'USD' THEN 1 ELSE 0 END) AS foreignCount
 FROM transactions t JOIN accounts a ON a.id=t.account_id
 WHERE ${SHOWN}`,
        )
        .safeIntegers()
        .get() as Record<string, bigint | null>)
    : null;
  const row = db
    .prepare(
      `SELECT
 sum(CASE WHEN l.pending=0 AND l.is_foreign=0 AND l.amount_cents>0 THEN l.amount_cents ELSE 0 END) AS moneyIn,
 sum(CASE WHEN l.pending=0 AND l.is_foreign=0 AND l.amount_cents<0 THEN -l.amount_cents ELSE 0 END) AS moneyOut,
 sum(CASE WHEN l.pending=0 AND l.is_foreign=0 THEN l.amount_cents ELSE 0 END) AS net,
 -sum(CASE WHEN l.counts_as_spending=1 THEN l.amount_cents ELSE 0 END) AS netSpend${
   counts
     ? ""
     : `,
 count(DISTINCT l.transaction_id) AS count,
 count(DISTINCT CASE WHEN l.is_foreign=1 THEN l.transaction_id END) AS foreignCount`
 }
 FROM v_ledger_lines l WHERE ${where.sql}`,
    )
    .safeIntegers()
    .get(...where.params) as Record<string, bigint | null>;
  return {
    count: exact((counts ?? row).count),
    moneyInCents: exact(row.moneyIn),
    moneyOutCents: exact(row.moneyOut),
    netCents: exact(row.net),
    netSpendCents: exact(row.netSpend),
    foreignCount: exact((counts ?? row).foreignCount),
  };
}

export function matchingIds(db: Db, filter: Filter): string[] {
  const where = matched(filter);
  return db
    .prepare(
      `SELECT DISTINCT l.transaction_id FROM v_ledger_lines l WHERE ${where.sql} ORDER BY l.transaction_id`,
    )
    .pluck()
    .all(...where.params) as string[];
}

export function matchingCount(db: Db, filter: Filter): number {
  const where = matched(filter);
  return Number(
    db
      .prepare(
        `SELECT count(DISTINCT l.transaction_id) FROM v_ledger_lines l WHERE ${where.sql}`,
      )
      .pluck()
      .get(...where.params),
  );
}

export type BankDetails = {
  /** "120 Main St, Springfield, IL". */
  place: string | null;
  store: string | null;
  website: string | null;
  /** Who was on the other side, when that adds to the merchant's name. */
  parties: string[];
};

/** Reads Plaid's record, whose fields may all be missing, blank or null. */
export function bankDetails(
  payload: string,
  merchant: string,
): BankDetails | null {
  const text = (value: unknown) =>
    (typeof value === "string" && value.trim().slice(0, 200)) || null;
  const object = (value: unknown) =>
    (value && typeof value === "object" ? value : {}) as Record<
      string,
      unknown
    >;
  const raw = object(JSON.parse(payload));
  const at = object(raw.location);
  // A country alone says nothing about where a purchase was made.
  const near = [at.address, at.city, at.region].map(text).filter(Boolean);
  const names = (Array.isArray(raw.counterparties) ? raw.counterparties : [])
    .map((party) => text(object(party).name))
    .concat(
      text(object(raw.payment_meta).payer),
      text(object(raw.payment_meta).payee),
    )
    .filter((name) => name !== null);
  const seen = new Set([merchant.trim().toLowerCase()]);
  const details = {
    place: near.join(", ") || null,
    store: text(at.store_number),
    website: text(raw.website),
    parties: names.filter((name) => {
      const key = name.toLowerCase();
      return !seen.has(key) && !!seen.add(key);
    }),
  };
  return details.place ||
    details.store ||
    details.website ||
    details.parties.length
    ? details
    : null;
}

export type TransactionDetail = {
  id: string;
  date: string;
  amountCents: number;
  merchant: string;
  merchantSource: string;
  /** What the bank calls the merchant, whatever name is shown. */
  bankMerchant: string;
  description: string;
  notes: string | null;
  /** What a payment was for, from the payment app's email. */
  bankNote: string | null;
  accountId: string;
  currency: string;
  categoryId: string | null;
  categorySource: string;
  userType: string | null;
  ruleType: string | null;
  type: string | null;
  typeReason: string | null;
  pending: boolean;
  excluded: boolean;
  needsReview: boolean;
  reviewed: boolean;
  spreadMonths: number;
  refundOf: string | null;
  plaidPrimary: string | null;
  plaidDetailed: string | null;
  splits: {
    id: string;
    categoryId: string | null;
    amountCents: number;
    excluded: boolean;
    flagged: boolean;
  }[];
  tags: TagRow[];
  pair: { id: string; partnerId: string; derived: boolean } | null;
  recurring: {
    id: string;
    recurringId: string;
    name: string;
    dueDate: string;
    status: string;
    amountCents: number;
  } | null;
  /** The day the card was used, when the bank says; `date` is when it posted. */
  authorizedDate: string | null;
  /** What else the bank's record says about who and where, if anything. */
  bankDetails: BankDetails | null;
  /** Money that came back against this purchase. */
  refunds: { id: string }[];
  /** The Venmo payment it is, or could be. */
  venmo: LinePayment | null;
  /** What an agent would file it under, if nobody has answered yet. */
  suggestion: Suggestion | null;
  history: {
    batchId: string;
    /** When the change was made, ISO 8601. */
    at: string;
    /** The same change touched other transactions too. */
    shared: boolean;
    actor: string;
    /** The name of the agent, when one made it. */
    agent: string | null;
    entity: string;
    rowId: string;
    field: string;
    before: string;
    after: string;
  }[];
};

export function getTransaction(db: Db, id: string): TransactionDetail {
  const row = db
    .prepare(
      `SELECT t.id, t.date, t.amount_cents AS amountCents, t.merchant,
 t.merchant_source AS merchantSource,
 CASE WHEN t.merchant_source='provider' THEN t.merchant
  ELSE coalesce(t.bank_merchant, nullif(t.description,''), t.merchant) END AS bankMerchant,
 t.description, t.notes, t.bank_note AS bankNote, t.account_id AS accountId, a.currency, t.category_id AS categoryId, t.category_source AS categorySource,
 t.user_type AS userType, t.rule_type AS ruleType, t.type, t.type_reason AS typeReason,
 t.pending, t.excluded, t.needs_review AS needsReview, t.reviewed,
 t.spread_months AS spreadMonths, t.refund_of AS refundOf, t.plaid_primary AS plaidPrimary,
 t.plaid_detailed AS plaidDetailed
 FROM transactions t JOIN accounts a ON a.id=t.account_id
 WHERE t.id=? AND ${VISIBLE}`,
    )
    .get(id) as
    | {
        id: string;
        date: string;
        amountCents: number;
        merchant: string;
        merchantSource: string;
        bankMerchant: string;
        description: string;
        notes: string | null;
        bankNote: string | null;
        accountId: string;
        currency: string;
        categoryId: string | null;
        categorySource: string;
        userType: string | null;
        ruleType: string | null;
        type: string | null;
        typeReason: string | null;
        pending: number;
        excluded: number;
        needsReview: number;
        reviewed: number;
        spreadMonths: number;
        refundOf: string | null;
        plaidPrimary: string | null;
        plaidDetailed: string | null;
      }
    | undefined;
  if (!row) throw new TransactionError(404, "That transaction does not exist.");
  const splits = splitState(db, id).map((split) => ({
    id: split.id,
    categoryId: split.categoryId,
    amountCents: split.amountCents,
    excluded: Boolean(split.excluded),
    flagged: Boolean(split.flagged),
  }));
  const pair = db
    .prepare(
      `SELECT id, out_id AS outId, in_id AS inId, derived FROM transfer_pairs
 WHERE deleted_at IS NULL AND out_id=?
 UNION ALL SELECT id, out_id, in_id, derived FROM transfer_pairs
 WHERE deleted_at IS NULL AND in_id=?`,
    )
    .get(id, id) as
    { id: string; outId: string; inId: string; derived: number } | undefined;
  const recurring = db
    .prepare(
      `SELECT o.id, o.recurring_id AS recurringId, r.name, o.due_date AS dueDate,
 o.status, o.amount_cents AS amountCents
 FROM recurring_occurrences o JOIN recurrings r ON r.id=o.recurring_id
 WHERE o.deleted_at IS NULL AND o.matched_transaction_id=?`,
    )
    .get(id) as TransactionDetail["recurring"] | undefined;
  const history = (
    db
      .prepare(
        `SELECT a.batch_id AS batchId, b.created_at AS at, a.actor,
 CASE WHEN a.actor='agent' THEN m.label END AS agent, a.entity,
 a.row_id AS rowId, a.field, a.before, a.after,
 EXISTS(SELECT 1 FROM audit_log o WHERE o.batch_id=a.batch_id AND (
  (o.entity='transactions' AND o.row_id<>@id)
  OR (o.entity='transaction_tags' AND o.row_id IN (SELECT id FROM transaction_tags WHERE transaction_id<>@id))
  OR (o.entity='transaction_splits' AND o.row_id IN (SELECT id FROM transaction_splits WHERE transaction_id<>@id))
 )) AS shared
 FROM audit_log a JOIN audit_batches b ON b.id=a.batch_id
 LEFT JOIN mcp_tokens m ON m.id=b.actor_id
 -- Who set a value is logged beside it, for Undo; only the values are news.
 WHERE a.field NOT IN (SELECT value FROM json_each('["category_source","merchant_source","notes_source","excluded_source","reviewed_source","tag_source"]'))
 AND a.before IS NOT a.after
 AND ((a.entity='transactions' AND a.row_id=@id)
 OR (a.entity='transaction_splits' AND a.row_id IN (SELECT id FROM transaction_splits WHERE transaction_id=@id))
 OR (a.entity='transaction_tags' AND a.row_id IN (SELECT id FROM transaction_tags WHERE transaction_id=@id)))
 ORDER BY a.rowid`,
      )
      .all({ id }) as (Omit<TransactionDetail["history"][number], "shared"> & {
      shared: number;
    })[]
  ).map((change) => ({ ...change, shared: Boolean(change.shared) }));
  const bank = db
    .prepare(
      `SELECT json_extract(p.payload,'$.authorized_date') authorizedDate, p.payload
 FROM transaction_provider_links l
 JOIN provider_transactions p ON p.id=l.provider_transaction_id
 WHERE l.transaction_id=? AND l.deleted_at IS NULL AND p.deleted_at IS NULL
 ORDER BY l.rowid DESC LIMIT 1`,
    )
    .get(id) as { authorizedDate: string | null; payload: string } | undefined;
  const refunds = db
    .prepare(
      `SELECT t.id FROM transactions t WHERE t.refund_of=? AND ${VISIBLE}
 ORDER BY t.date, t.id`,
    )
    .all(id) as { id: string }[];
  return {
    id: row.id,
    date: row.date,
    amountCents: row.amountCents,
    merchant: row.merchant,
    merchantSource: row.merchantSource,
    bankMerchant: row.bankMerchant,
    description: row.description,
    notes: row.notes,
    bankNote: row.bankNote,
    accountId: row.accountId,
    currency: row.currency,
    categoryId: row.categoryId,
    categorySource: row.categorySource,
    userType: row.userType,
    ruleType: row.ruleType,
    type: row.type,
    typeReason: row.typeReason,
    pending: Boolean(row.pending),
    excluded: Boolean(row.excluded),
    needsReview: Boolean(row.needsReview),
    reviewed: Boolean(row.reviewed),
    spreadMonths: row.spreadMonths,
    refundOf: row.refundOf,
    plaidPrimary: row.plaidPrimary,
    plaidDetailed: row.plaidDetailed,
    splits,
    tags: tagsFor(db, [id]).get(id) ?? [],
    pair: pair
      ? {
          id: pair.id,
          partnerId: pair.outId === id ? pair.inId : pair.outId,
          derived: Boolean(pair.derived),
        }
      : null,
    recurring: recurring ?? null,
    authorizedDate: bank?.authorizedDate ?? null,
    bankDetails: bank ? bankDetails(bank.payload, row.merchant) : null,
    refunds,
    venmo: linePayment(db, row),
    suggestion: suggestionsFor(db, [id]).get(id) ?? null,
    history,
  };
}

export type TransactionPatch = {
  categoryId?: string | null;
  merchant?: string | null;
  notes?: string | null;
  tags?: string[];
  type?: "regular" | "income" | "transfer" | null;
  /** Null withdraws the choice, leaving it to the rules. */
  excluded?: boolean | null;
  reviewed?: boolean | null;
  /**
   * With `reviewed`: the category that was on screen, null for none. What was
   * seen is what is saved, though the classifier may have guessed again since.
   */
  seenCategoryId?: string | null;
  spreadMonths?: 1 | 3 | 6 | 12;
};

const FORBIDDEN = ["amountCents", "date", "description", "amount_cents"];

export function patchTransaction(
  db: Db,
  id: string,
  patch: TransactionPatch & Record<string, unknown>,
  actor: Actor = { actor: "user" },
) {
  rejectBankFields(patch);
  const current = loadTx(db, id);
  const changes = changesFor(db, current, patch);
  if (!changes.length) return { id, batch: null };
  const batch = edit(db, actor, changes, ...restored(db, [id], patch));
  return { id, batch };
}

export function previewBulk(
  db: Db,
  target: { ids?: string[]; filter?: Filter },
) {
  const ids = resolveIds(db, target);
  return { count: ids.length, ids };
}

export function applyBulk(
  db: Db,
  target: { ids?: string[]; filter?: Filter },
  expectedCount: number,
  patch: TransactionPatch & Record<string, unknown>,
  actor: Actor = { actor: "user" },
  /** The category on screen for each row that was, as `seenCategoryId`. */
  seen: Readonly<Record<string, string | null>> = {},
) {
  rejectBankFields(patch);
  if (!Number.isInteger(expectedCount) || expectedCount < 0)
    throw new TransactionError(400, "Enter the count that was shown.", "count");
  return write(db, () => {
    const ids = resolveIds(db, target);
    if (ids.length !== expectedCount)
      throw new TransactionError(
        409,
        "The number of transactions has changed. Check the count and try again.",
        "count",
      );
    const types = categoryTypes(db);
    const changes = ids.flatMap((id) =>
      changesFor(
        db,
        loadTx(db, id),
        id in seen ? { ...patch, seenCategoryId: seen[id] } : patch,
        types,
      ),
    );
    if (!changes.length) return { count: ids.length, batch: null };
    const batch = edit(db, actor, changes, ...restored(db, ids, patch));
    return { count: ids.length, batch };
  });
}

export function setSplits(
  db: Db,
  id: string,
  parts: {
    id?: string;
    categoryId: string | null;
    amountCents: number;
    excluded?: boolean;
  }[],
  actor: Actor = { actor: "user" },
) {
  const current = loadTx(db, id);
  const splits: Split[] = parts.map((part) => ({
    id: part.id ?? randomUUIDv7(),
    transactionId: id,
    categoryId: part.categoryId,
    amountCents: part.amountCents,
    excluded: part.excluded,
  }));
  const error = splitError({ id, amountCents: current.amountCents }, splits);
  if (error) throw new TransactionError(400, error, "splits");
  const types = categoryTypes(db);
  for (const split of splits) {
    if (!Number.isInteger(split.amountCents))
      throw new TransactionError(
        400,
        "Split amounts must be whole cents.",
        "splits",
      );
    if (!split.categoryId) continue;
    requireCategory(db, split.categoryId);
    if (!fits(types, split.categoryId, current.type))
      throw new TransactionError(
        400,
        misfit(types, split.categoryId),
        "splits",
      );
  }
  const batch = edit(db, actor, [
    { entity: "transactions", rowId: id, parts: splits },
  ]);
  return { id, batch };
}

export function clearSplits(
  db: Db,
  id: string,
  actor: Actor = { actor: "user" },
) {
  loadTx(db, id);
  const batch = edit(db, actor, [
    { entity: "transactions", rowId: id, parts: [] },
  ]);
  return { id, batch };
}

export function undoBatch(
  db: Db,
  batchId: string,
  actor: Actor = { actor: "user" },
  today?: string,
) {
  try {
    const { batch, skipped } = undo(db, actor, batchId, today);
    return { batch, skipped, left: skipWords(db, skipped) };
  } catch (error) {
    if (error instanceof Error && error.message === "Cannot undo this batch")
      throw new TransactionError(404, "That change cannot be undone.");
    throw error;
  }
}

type TxRow = {
  id: string;
  amountCents: number;
  merchant: string;
  description: string;
  notes: string | null;
  categoryId: string | null;
  categorySource: string;
  merchantSource: string;
  bankMerchant: string | null;
  userType: string | null;
  type: string | null;
  excluded: number;
  reviewed: number;
  spreadMonths: number;
  plaidPrimary: string | null;
  plaidDetailed: string | null;
};

function loadTx(db: Db, id: string): TxRow {
  const row = db
    .prepare(
      `SELECT id, amount_cents AS amountCents, merchant, description, notes,
 category_id AS categoryId, category_source AS categorySource,
 merchant_source AS merchantSource, bank_merchant AS bankMerchant,
 user_type AS userType, type, excluded, reviewed,
 spread_months AS spreadMonths, plaid_primary AS plaidPrimary,
 plaid_detailed AS plaidDetailed
 FROM transactions t WHERE t.id=? AND ${VISIBLE}`,
    )
    .get(id) as TxRow | undefined;
  if (!row) throw new TransactionError(404, "That transaction does not exist.");
  return row;
}

function changesFor(
  db: Db,
  current: TxRow,
  patch: TransactionPatch,
  types = categoryTypes(db),
) {
  const changes: Parameters<typeof edit>[2] = [];
  const set = (field: string, value: string | number | null) =>
    changes.push({
      entity: "transactions",
      rowId: current.id,
      field,
      value,
    });

  // What it will count as. Clearing the choice leaves that to typing.
  const type = patch.type === undefined ? current.type : patch.type;
  if (patch.categoryId === null)
    changes.push(...bankCategoryBack(db, types, current, type));
  else if (patch.categoryId !== undefined) {
    requireCategory(db, patch.categoryId);
    if (!fits(types, patch.categoryId, type))
      throw new TransactionError(
        400,
        misfit(types, patch.categoryId),
        "categoryId",
      );
    set("category_id", patch.categoryId);
    set("category_source", "user");
  }
  if (patch.type)
    changes.push(
      ...withoutMisfits(
        db,
        types,
        current,
        patch.type,
        patch.categoryId === undefined,
      ),
    );
  if ("merchant" in patch) {
    if (patch.merchant === null) {
      set(
        "merchant",
        current.merchantSource === "provider"
          ? current.merchant
          : (current.bankMerchant ?? (current.description || current.merchant)),
      );
      set("merchant_source", "provider");
    } else if (patch.merchant !== undefined) {
      const name = patch.merchant.trim();
      if (!name)
        throw new TransactionError(400, "Enter a merchant name.", "merchant");
      set("merchant", name);
      set("merchant_source", "user");
    }
  }
  if ("notes" in patch) set("notes", patch.notes ?? null);
  if ("type" in patch) {
    if (patch.type === null) set("user_type", null);
    else if (patch.type !== undefined) {
      if (!["regular", "income", "transfer"].includes(patch.type))
        throw new TransactionError(400, "Enter a valid type.", "type");
      set("user_type", patch.type);
    }
  }
  for (const field of ["excluded", "reviewed"] as const) {
    const value = patch[field];
    if (value === undefined) continue;
    set(field, value ? 1 : 0);
    // Their own later choice, made elsewhere, outlasts an older screen.
    if (
      field === "reviewed" &&
      value &&
      patch.categoryId === undefined &&
      patch.seenCategoryId !== undefined &&
      patch.seenCategoryId !== current.categoryId &&
      current.categorySource !== "user"
    ) {
      const seen = patch.seenCategoryId;
      if (seen !== null) {
        requireCategory(db, seen);
        if (!fits(types, seen, type))
          throw new TransactionError(400, misfit(types, seen), "categoryId");
      }
      set("category_id", seen);
      set("category_source", seen === null ? "none" : "user");
      continue;
    }
    // Saying a filled-in category is right makes it this person's own, so that
    // no later sync or lesson moves it.
    if (
      field === "reviewed" &&
      value &&
      !("categoryId" in patch) &&
      current.categoryId &&
      current.categorySource === "provider" &&
      fits(types, current.categoryId, type) &&
      db.prepare("SELECT 1 FROM guesses WHERE transaction_id=?").get(current.id)
    ) {
      set("category_id", current.categoryId);
      set("category_source", "user");
    }
    if (value === null) set(field + "_source", "none");
  }
  if (patch.spreadMonths !== undefined) {
    if (![1, 3, 6, 12].includes(patch.spreadMonths))
      throw new TransactionError(
        400,
        "Spread over 1, 3, 6 or 12 months.",
        "spreadMonths",
      );
    set("spread_months", patch.spreadMonths);
  }
  if (patch.tags) {
    const wanted = uniqueIds(patch.tags);
    for (const tagId of wanted) requireTag(db, tagId);
    const existing = db
      .prepare(
        `SELECT id, tag_id AS tagId FROM transaction_tags
 WHERE transaction_id=? AND deleted_at IS NULL`,
      )
      .all(current.id) as { id: string; tagId: string }[];
    const have = new Set(existing.map((row) => row.tagId));
    for (const row of existing)
      if (!wanted.includes(row.tagId))
        changes.push({
          entity: "transaction_tags",
          rowId: row.id,
          field: "deleted_at",
          value: new Date().toISOString(),
        });
    for (const tagId of wanted)
      if (!have.has(tagId))
        changes.push({
          entity: "transaction_tags",
          rowId: randomUUIDv7(),
          create: { transaction_id: current.id, tag_id: tagId },
        });
  }
  return changes;
}

/** The bank's category, unless that is for another type. */
function bankCategoryBack(
  db: Db,
  types: CategoryTypes,
  current: TxRow,
  type: string | null,
): Mutation[] {
  const bank = providerCategory(db, current);
  const value = fits(types, bank, type) ? bank : null;
  const at = { entity: "transactions", rowId: current.id };
  return [
    { ...at, field: "category_id", value },
    { ...at, field: "category_source", value: value ? "provider" : "none" },
  ];
}

/**
 * Takes away the categories that a new type leaves out of place. A row without
 * one gets the bank's, which may have been taken away the same way.
 */
function withoutMisfits(
  db: Db,
  types: CategoryTypes,
  current: TxRow,
  type: string | null,
  ownToo = true,
): Mutation[] {
  const changes: Mutation[] = [];
  if (
    ownToo &&
    (current.categoryId === null || !fits(types, current.categoryId, type))
  )
    changes.push(...bankCategoryBack(db, types, current, type));
  const parts = splitState(db, current.id);
  if (parts.some((part) => !fits(types, part.categoryId, type)))
    changes.push({
      entity: "transactions",
      rowId: current.id,
      parts: parts.map((part) => ({
        ...part,
        categoryId: fits(types, part.categoryId, type) ? part.categoryId : null,
      })),
    });
  return changes;
}

/** The same, for a type set by something other than a patch. */
export const refit = (db: Db, id: string, type: string): Mutation[] =>
  withoutMisfits(db, categoryTypes(db), loadTx(db, id), type);

/**
 * Once a choice is cleared, the rules' result for it comes back. A cleared type
 * is then worked out again, and only after that is it known what still fits.
 */
function restored(
  db: Db,
  ids: string[],
  patch: TransactionPatch,
): (() => Mutation[])[] {
  const names = {
    categoryId: "category",
    merchant: "merchant",
    notes: "notes",
    type: "type",
    excluded: "excluded",
    reviewed: "reviewed",
  } as const;
  const cleared: Cleared[] = [];
  for (const [key, name] of Object.entries(names))
    if (patch[key as keyof typeof names] === null) cleared.push(name);
  if (!cleared.length) return [];
  const steps = [() => ruleChanges(db, ids, cleared)];
  if (patch.type === null)
    steps.push(() => {
      retype(db);
      const types = categoryTypes(db);
      return ids.flatMap((id) => {
        const current = loadTx(db, id);
        if (patch.categoryId && !fits(types, patch.categoryId, current.type))
          throw new TransactionError(
            400,
            misfit(types, patch.categoryId),
            "categoryId",
          );
        return withoutMisfits(db, types, current, current.type);
      });
    });
  return steps;
}

function resolveIds(
  db: Db,
  target: { ids?: string[]; filter?: Filter },
): string[] {
  if (target.ids && target.filter)
    throw new TransactionError(
      400,
      "Send a list of ids or a filter, not both.",
    );
  if (target.ids) {
    const ids = uniqueIds(target.ids);
    if (!ids.length) return [];
    const found = db
      .prepare(
        `SELECT t.id FROM transactions t WHERE ${VISIBLE}
 AND t.id IN (SELECT value FROM json_each(?)) ORDER BY t.id`,
      )
      .pluck()
      .all(JSON.stringify(ids)) as string[];
    if (found.length !== ids.length)
      throw new TransactionError(
        400,
        "One of those transactions does not exist.",
        "ids",
      );
    return found;
  }
  if (target.filter) return matchingIds(db, target.filter);
  throw new TransactionError(400, "Send a list of ids or a filter.");
}

function providerCategory(db: Db, current: TxRow): string | null {
  for (const key of [current.plaidDetailed, current.plaidPrimary]) {
    if (!key) continue;
    const id = db
      .prepare(
        `SELECT k.category_id FROM category_provider_keys k
 JOIN categories c ON c.id=k.category_id
 WHERE k.provider_key=? AND k.deleted_at IS NULL AND c.deleted_at IS NULL`,
      )
      .pluck()
      .get(key);
    if (typeof id === "string") return id;
  }
  return null;
}

function requireCategory(db: Db, id: string) {
  const row = db
    .prepare("SELECT id FROM categories WHERE id=? AND deleted_at IS NULL")
    .get(id);
  if (!row)
    throw new TransactionError(
      400,
      "That category does not exist.",
      "categoryId",
    );
}

function requireTag(db: Db, id: string) {
  const row = db
    .prepare("SELECT id FROM tags WHERE id=? AND deleted_at IS NULL")
    .get(id);
  if (!row) throw new TransactionError(400, "That tag does not exist.", "tags");
}

function uniqueIds(ids: string[]) {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id))
      throw new TransactionError(400, "Each id may appear only once.", "ids");
    seen.add(id);
  }
  return [...ids];
}

function rejectBankFields(patch: Record<string, unknown>) {
  for (const field of FORBIDDEN)
    if (field in patch)
      throw new TransactionError(
        400,
        "Bank amounts, dates and descriptions cannot be changed.",
        field,
      );
}

function asListItem(row: Record<string, unknown>): TransactionListItem {
  return {
    id: String(row.id),
    date: String(row.date),
    amountCents: Number(row.amountCents),
    merchant: String(row.merchant),
    description: String(row.description),
    accountId: String(row.accountId),
    currency: String(row.currency),
    categoryId: (row.categoryId as string | null) ?? null,
    categorySource: String(row.categorySource),
    type: (row.type as string | null) ?? null,
    pending: Boolean(row.pending),
    excluded: Boolean(row.excluded),
    needsReview: Boolean(row.needsReview),
    reviewed: Boolean(row.reviewed),
    notes: (row.notes as string | null) ?? null,
    bankNote: (row.bankNote as string | null) ?? null,
    spreadMonths: Number(row.spreadMonths),
    tags: [],
    typeReason: (row.typeReason as string | null) ?? null,
    splits: [],
    recurring: Boolean(row.recurring),
  };
}

function splitsFor(db: Db, ids: readonly string[]) {
  const map = new Map<string, TransactionListItem["splits"]>();
  if (!ids.length) return map;
  const rows = db
    .prepare(
      `SELECT transaction_id AS id, category_id AS categoryId, amount_cents AS amountCents
 FROM transaction_splits WHERE deleted_at IS NULL
 AND transaction_id IN (SELECT value FROM json_each(?))
 ORDER BY transaction_id, rowid`,
    )
    .all(JSON.stringify(ids)) as {
    id: string;
    categoryId: string | null;
    amountCents: number;
  }[];
  for (const { id, ...part } of rows) {
    const list = map.get(id);
    if (list) list.push(part);
    else map.set(id, [part]);
  }
  return map;
}

function exact(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n))
    throw new Error(`Total leaves the safe integer range: ${value}`);
  return n;
}
