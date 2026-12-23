// What follows every sync, live or demo, in one transaction and one order:
// 0. Venmo payments, each a transaction of its own, what they were for, and which
//    bank lines only moved their money
// 1. Bank category to our category (never replacing a user's, rule's or agent's)
// 2. Rules
// 3. Recurring bills, and the shares left out of them
// 4. Transaction types
//
// Reads shared account, category, provider-key and touched transaction rows
// once rather than once per step. Writes no audit entries and changes nothing
// when replayed.
import type { Account } from "@budget-buddy/domain";
import { write, type Db } from "./database.ts";
import { namePayments } from "./payments.ts";
import { detectAfterSync, detectAll, splitShares } from "./recurring.ts";
import { reconcileScheduled } from "./scheduled.ts";
import {
  adoptPendingSources,
  applyRulesShared,
  loadRuleRows,
  type RuleTxRow,
} from "./rules.ts";
import { loadProviderCategories, bankCategory } from "./starter.ts";
import { retype, type Retyped } from "./typing.ts";

const KEEP_SOURCES = new Set(["user", "rule", "agent"]);

export interface AfterSyncChanges {
  /** New or modified transaction ids that need bank-category mapping and rules. */
  transactionIds: readonly string[];
  /** Merchants whose recurring series may have changed. */
  merchants: readonly string[];
  /** Run full recurring detection (e.g. initial import on an empty schedule). */
  fullRecurring?: boolean;
}

export interface AfterSyncResult {
  categorized: number;
  ruled: number;
  typed: Retyped;
}

export type AfterSyncStep = (step: string) => void;

function mapBankCategories(
  db: Db,
  rows: RuleTxRow[],
  providerKeys: ReadonlyMap<string, string>,
): number {
  const updates: { id: string; categoryId: string | null; source: string }[] =
    [];
  for (const row of rows) {
    if (KEEP_SOURCES.has(row.categorySource) || row.split) continue;
    const nextId = bankCategory(providerKeys, row);
    const nextSource = nextId ? "provider" : "none";
    if (row.categoryId === nextId && row.categorySource === nextSource)
      continue;
    updates.push({ id: row.id, categoryId: nextId, source: nextSource });
    row.categoryId = nextId;
    row.categorySource = nextSource;
  }
  if (!updates.length) return 0;
  if (updates.length <= 32) {
    const stmt = db.prepare(
      "UPDATE transactions SET category_id=?, category_source=? WHERE id=?",
    );
    for (const u of updates) stmt.run(u.categoryId, u.source, u.id);
    return updates.length;
  }
  const groups = new Map<
    string,
    { categoryId: string | null; source: string; ids: string[] }
  >();
  for (const u of updates) {
    const key = `${u.source}\0${u.categoryId ?? ""}`;
    const group = groups.get(key);
    if (group) group.ids.push(u.id);
    else
      groups.set(key, {
        categoryId: u.categoryId,
        source: u.source,
        ids: [u.id],
      });
  }
  const stmt = db.prepare(
    `UPDATE transactions SET category_id=?, category_source=?
     WHERE id IN (SELECT value FROM json_each(?))`,
  );
  for (const g of groups.values())
    stmt.run(g.categoryId, g.source, JSON.stringify(g.ids));
  return updates.length;
}

/**
 * The one post-sync step, run inside the sync's transaction:
 * bank category -> rules -> recurring bills -> types.
 */
export function afterSync(
  db: Db,
  changes: AfterSyncChanges,
  today: string,
  onStep?: AfterSyncStep,
): AfterSyncResult {
  return write(db, () => {
    const payments = namePayments(db);
    const uniqueIds = [
      ...new Set([...changes.transactionIds, ...payments.ids]),
    ];
    const merchantSet = new Set(
      [...changes.merchants, ...payments.merchants].filter(Boolean),
    );

    if (!uniqueIds.length && !merchantSet.size && !changes.fullRecurring) {
      onStep?.("retype");
      return { categorized: 0, ruled: 0, typed: retype(db) };
    }

    // One shared read of accounts, categories, provider keys and touched rows.
    const accountRows = db
      .prepare("SELECT id, kind, currency, deleted_at FROM accounts")
      .all() as (Pick<Account, "id" | "kind" | "currency"> & {
      deleted_at: string | null;
    })[];
    const accounts = new Map<string, Account>();
    const liveAccounts = new Set<string>();
    for (const a of accountRows) {
      accounts.set(a.id, {
        id: a.id,
        kind: a.kind,
        currency: a.currency,
        balanceCents: null,
      });
      if (a.deleted_at === null) liveAccounts.add(a.id);
    }

    const categoryRows = db
      .prepare(
        `SELECT c.id, c.deleted_at AS deletedAt, c.excluded AS catExcluded, g.excluded AS grpExcluded
         FROM categories c JOIN category_groups g ON g.id=c.group_id`,
      )
      .all() as {
      id: string;
      deletedAt: string | null;
      catExcluded: number;
      grpExcluded: number;
    }[];
    const liveCategories = new Set<string>();
    const hiddenCategories = new Set<string>();
    for (const c of categoryRows) {
      if (c.deletedAt === null) liveCategories.add(c.id);
      if (c.catExcluded || c.grpExcluded) hiddenCategories.add(c.id);
    }

    const providerKeys = loadProviderCategories(db);
    if (uniqueIds.length) adoptPendingSources(db, uniqueIds);
    const rows = uniqueIds.length ? loadRuleRows(db, uniqueIds) : [];

    // 1. Bank category to our category.
    onStep?.("categories");
    const categorized = mapBankCategories(db, rows, providerKeys);

    // 2. Rules.
    onStep?.("rules");
    const ruled = applyRulesShared(db, rows, {
      categories: liveCategories,
      accounts,
      liveAccounts,
      providerKeys,
    });
    for (const m of ruled.merchants) if (m) merchantSet.add(m);

    // 3. Scheduled charges, before bills, so that a bill takes only what is left.
    // Then recurring bills.
    onStep?.("recurring");
    reconcileScheduled(db);
    if (changes.fullRecurring) detectAll(db, today);
    else if (merchantSet.size > 0) detectAfterSync(db, [...merchantSet], today);
    splitShares(db);

    // 4. Transaction types.
    onStep?.("retype");
    const typed = retype(db, {
      shared: { accounts, hidden: hiddenCategories },
    });

    return { categorized, ruled: ruled.changed, typed };
  });
}
