// Loads domain facts into a database and reads them back, independently of the
// code under test.
import { randomUUIDv7 } from "node:crypto";
import assert from "node:assert/strict";
import { ledgerLines, typeTransactions } from "@budget-buddy/domain";
import type { Facts, Transaction, Split } from "@budget-buddy/domain";
import type { Db } from "../src/database.ts";
import { ledgerRows } from "../src/ledger.ts";
import { PAYMENT } from "../src/payment-sql.ts";

const insertCache = new WeakMap<
  Db,
  Map<string, { run(...params: unknown[]): unknown }>
>();

export function insert(
  db: Db,
  table: string,
  row: Record<string, string | number | null>,
) {
  const names = Object.keys(row);
  const sql = `INSERT INTO ${table}(${names}) VALUES(${names.map(() => "?")})`;
  let bySql = insertCache.get(db);
  if (!bySql) {
    bySql = new Map();
    insertCache.set(db, bySql);
  }
  let stmt = bySql.get(sql);
  if (!stmt) {
    stmt = db.prepare(sql) as { run(...params: unknown[]): unknown };
    bySql.set(sql, stmt);
  }
  stmt.run(...Object.values(row));
}

export const transactionRow = (t: Transaction) => ({
  id: t.id,
  account_id: t.accountId,
  date: t.date,
  amount_cents: t.amountCents,
  merchant: t.merchant,
  pending: Number(t.pending),
  category_id: t.categoryId,
  category_source: t.categorySource ?? "none",
  plaid_primary: t.plaidPrimary ?? null,
  plaid_detailed: t.plaidDetailed ?? null,
  user_type: t.userType ?? null,
  rule_type: t.ruleType ?? null,
  excluded: Number(t.excluded ?? false),
  voided: Number(t.voided ?? false),
  deleted_at: t.deleted ? "2026-01-01" : null,
  spread_months: t.spreadMonths ?? 1,
  pending_transaction_id: t.pendingTransactionId ?? null,
});

/**
 * Inserts facts, giving every alias a real id. Ids are handed out in alias order,
 * so ties break the same way as in the facts. Returns alias to id.
 */
export function load(db: Db, facts: Facts): (alias: string) => string {
  const aliases = [
    ...facts.accounts,
    ...facts.groups,
    ...facts.categories,
    ...facts.transactions,
    ...facts.splits,
    ...facts.occurrences,
    ...facts.occurrences.map((o) => ({ id: o.recurringId })),
  ]
    .map((x) => x.id)
    .sort();
  const ids = new Map<string, string>();
  for (const alias of aliases)
    if (!ids.has(alias)) ids.set(alias, randomUUIDv7());
  const id = (alias: string) => {
    const found = ids.get(alias);
    assert.ok(found, "unknown alias " + alias);
    return found;
  };
  db.transaction(() => {
    for (const a of facts.accounts)
      insert(db, "accounts", {
        id: id(a.id),
        kind: a.kind,
        currency: a.currency,
      });
    for (const g of facts.groups)
      insert(db, "category_groups", {
        id: id(g.id),
        name: g.id,
        excluded: Number(g.excluded ?? false),
      });
    for (const c of facts.categories)
      insert(db, "categories", {
        id: id(c.id),
        name: c.id,
        group_id: id(c.groupId),
        excluded: Number(c.excluded ?? false),
      });
    // Posted rows may name a pending row that comes later in the list.
    db.pragma("defer_foreign_keys=ON");
    for (const t of facts.transactions)
      insert(db, "transactions", {
        ...transactionRow(t),
        id: id(t.id),
        account_id: id(t.accountId),
        category_id: t.categoryId && id(t.categoryId),
        pending_transaction_id:
          t.pendingTransactionId === undefined
            ? null
            : id(t.pendingTransactionId),
      });
    for (const s of facts.splits)
      insert(db, "transaction_splits", {
        id: id(s.id),
        transaction_id: id(s.transactionId),
        category_id: s.categoryId && id(s.categoryId),
        amount_cents: s.amountCents,
        excluded: Number(s.excluded ?? false),
        flagged: Number(s.flagged ?? false),
        date: s.date ?? null,
      });
    for (const o of facts.occurrences) {
      db.prepare(
        "INSERT OR IGNORE INTO recurrings(id,name) VALUES(?,'bill')",
      ).run(id(o.recurringId));
      const match = o.matchedTransactionId;
      insert(db, "recurring_occurrences", {
        id: id(o.id),
        recurring_id: id(o.recurringId),
        due_date: o.dueDate,
        amount_cents: o.amountCents,
        category_id: o.categoryId && id(o.categoryId),
        status: o.skipped ? "skipped" : match ? "matched" : "expected",
        matched_transaction_id: match && ids.has(match) ? id(match) : null,
      });
    }
  })();
  return id;
}

type Raw = Record<string, never>;
const rows = (db: Db, sql: string) => db.prepare(sql).all() as Raw[];

export function factsFromDb(db: Db): Facts {
  const settings: any = db.prepare("SELECT * FROM settings").get();
  return {
    ...(settings?.start_date && { startDate: settings.start_date }),
    accounts: rows(db, "SELECT * FROM accounts").map((a: any) => ({
      id: a.id,
      kind: a.kind,
      currency: a.currency,
      balanceCents: a.balance_cents,
    })),
    groups: rows(db, "SELECT * FROM category_groups").map((g: any) => ({
      id: g.id,
      excluded: !!g.excluded,
    })),
    categories: rows(db, "SELECT * FROM categories").map((c: any) => ({
      id: c.id,
      groupId: c.group_id,
      excluded: !!c.excluded,
    })),
    transactions: rows(db, `SELECT t.*, ${PAYMENT} FROM transactions t`).map(
      (t: any) => ({
        id: t.id,
        accountId: t.account_id,
        date: t.date,
        amountCents: t.amount_cents,
        merchant: t.merchant,
        pending: !!t.pending,
        categoryId: t.category_id,
        categorySource: t.category_source,
        plaidPrimary: t.plaid_primary ?? undefined,
        plaidDetailed: t.plaid_detailed ?? undefined,
        payment: t.payment ?? undefined,
        userType: t.user_type ?? undefined,
        ruleType: t.rule_type ?? undefined,
        excluded: !!t.excluded,
        voided: !!t.voided,
        deleted: t.deleted_at !== null,
        spreadMonths: t.spread_months,
        pendingTransactionId: t.pending_transaction_id ?? undefined,
      }),
    ),
    splits: rows(
      db,
      "SELECT * FROM transaction_splits WHERE deleted_at IS NULL",
    ).map((s: any): Split => ({
      id: s.id,
      transactionId: s.transaction_id,
      categoryId: s.category_id,
      amountCents: s.amount_cents,
      excluded: !!s.excluded,
      flagged: !!s.flagged,
      date: s.date,
    })),
    occurrences: rows(
      db,
      `SELECT o.*, coalesce(r.amount_cents,0)>0 AS income
       FROM recurring_occurrences o LEFT JOIN recurrings r ON r.id=o.recurring_id
       WHERE o.deleted_at IS NULL`,
    ).map((o: any) => ({
      id: o.id,
      recurringId: o.recurring_id,
      dueDate: o.due_date,
      amountCents: o.amount_cents,
      categoryId: o.category_id,
      skipped: o.status === "skipped",
      income: Boolean(o.income),
      matchedTransactionId: o.matched_transaction_id ?? undefined,
    })),
    baselines: [],
    overrides: [],
    rollovers: [],
  };
}

/** The view's lines in the domain's shape. */
export const viewLines = (db: Db, month?: string) =>
  ledgerRows(db, month).map(
    ({
      groupId: _group,
      merchant: _merchant,
      countsAsSpending: _counts,
      bankAmountCents: _bank,
      transactionExcluded: _excluded,
      ...line
    }) => line,
  );

/** The view and the saved typing agree with the domain run from scratch. */
export function matchesDomain(db: Db) {
  const facts = factsFromDb(db);
  // The domain asks about the leftover part alone. To Review lists whole
  // transactions, so the stored flag covers the parent until it is reviewed.
  const uneven = new Set(
    db
      .prepare(
        `SELECT s.transaction_id FROM transaction_splits s
 JOIN transactions t ON t.id=s.transaction_id
 WHERE s.deleted_at IS NULL AND s.flagged=1 AND t.reviewed=0`,
      )
      .pluck()
      .all() as string[],
  );
  assert.deepEqual(
    viewLines(db),
    ledgerLines(facts).map((line) =>
      uneven.has(line.transactionId) ? { ...line, needsReview: true } : line,
    ),
  );

  const typings = typeTransactions(facts);
  const stored = db
    .prepare(
      `SELECT id,type,type_reason,refund_of,needs_review,
 inherits_category,inherited_category_id,inherited_excluded FROM transactions`,
    )
    .all() as any[];
  for (const row of stored) {
    const want = typings.get(row.id);
    assert.deepEqual(
      row,
      {
        id: row.id,
        type: want?.type ?? null,
        type_reason: want?.reason ?? null,
        refund_of: want?.refundOf ?? null,
        needs_review: Number(
          want !== undefined && (want.needsReview || uneven.has(row.id)),
        ),
        inherits_category: Number(want?.inheritedCategoryId !== undefined),
        inherited_category_id: want?.inheritedCategoryId ?? null,
        inherited_excluded: Number(want?.inheritedExcluded ?? false),
      },
      "typing of " + row.id,
    );
  }
  const pairs = db
    .prepare(
      "SELECT out_id,in_id FROM transfer_pairs WHERE deleted_at IS NULL ORDER BY out_id",
    )
    .all() as { out_id: string; in_id: string }[];
  const wanted = [...typings]
    .filter(([id, t]) => {
      const amount = facts.transactions.find((x) => x.id === id)!.amountCents;
      return t.pairedWith !== undefined && amount < 0;
    })
    .map(([id, t]) => ({ out_id: id, in_id: t.pairedWith! }))
    .sort((a, b) => (a.out_id < b.out_id ? -1 : 1));
  // A row the user typed as something else drops its partner from its typing,
  // so compare the pairs both sides know about.
  for (const pair of wanted)
    assert.ok(
      pairs.some((p) => p.out_id === pair.out_id && p.in_id === pair.in_id),
      "missing pair " + pair.out_id,
    );
  assert.equal(pairs.length, wanted.length, "stored pairs");
}

/** Everything typing writes, to compare one moment with another. */
export const snapshot = (db: Db) => ({
  rows: db
    .prepare(
      `SELECT id,sync_seq,type,type_reason,refund_of,needs_review,reviewed,
 inherits_category,inherited_category_id,inherited_excluded,pair_candidate
 FROM transactions ORDER BY id`,
    )
    .all() as Record<string, unknown>[],
  pairs: db.prepare("SELECT * FROM transfer_pairs ORDER BY id").all(),
});
