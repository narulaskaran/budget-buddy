// Applies one collected bank update. Pages are reduced in the order they
// arrived, then written with the new cursor in a single transaction, and only
// if the stored cursor is still the one the sync started from.
import { randomUUIDv7 } from "node:crypto";
import {
  matchPending,
  monthOf,
  reconcileSplits,
  type Transaction,
} from "@budget-buddy/domain";
import { write, type Db } from "./database.ts";
import { replaceSplits, splitState } from "./split-store.ts";
import { retype } from "./typing.ts";

const CENTS = 1_000_000_000_000;
const ESTIMATE_KINDS = new Set(["checking", "savings", "cash", "credit"]);
const KEEP_SOURCES = new Set(["user", "rule", "agent"]);

export interface SyncTransaction {
  providerId: string;
  providerAccountId: string;
  date: string;
  amountCents: number;
  merchant: string;
  description: string;
  pending: boolean;
  pendingProviderId: string | null;
  plaidPrimary: string | null;
  plaidDetailed: string | null;
  raw: Readonly<Record<string, unknown>>;
}

export interface SyncRemoved {
  providerId: string;
  providerAccountId: string;
  raw?: Readonly<Record<string, unknown>>;
}

export interface SyncPage {
  added: SyncTransaction[];
  modified: SyncTransaction[];
  removed: SyncRemoved[];
  nextCursor: string;
  hasMore: boolean;
  history: string;
}

export interface SyncAccount {
  providerAccountId: string;
  name: string;
  mask: string | null;
  kind: string;
  currency: string;
  balanceCents: number | null;
  availableCents: number | null;
  creditLimitCents: number | null;
  asOf: string | null;
}

export interface SyncSecurity {
  providerSecurityId: string;
  name: string | null;
  ticker: string | null;
  currency: string | null;
  cashEquivalent: boolean;
}

export interface SyncHolding {
  providerAccountId: string;
  providerSecurityId: string;
  quantity: string | null;
  priceCents: number | null;
  valueCents: number | null;
  costBasisCents: number | null;
}

export interface SyncInvestment {
  providerId: string;
  providerAccountId: string;
  providerSecurityId: string | null;
  date: string;
  name: string;
  amountCents: number;
  quantity: string | null;
  priceCents: number | null;
  feesCents: number | null;
  type: string;
  subtype: string | null;
  raw: Readonly<Record<string, unknown>>;
}

export interface SyncStatus {
  institutionId: string | null;
  institutionName: string | null;
  consentExpiresAt: string | null;
  error: string | null;
}

export interface SyncBatch {
  connectionId: string;
  startCursor: string | null;
  pages: SyncPage[];
  accounts: SyncAccount[];
  securities: SyncSecurity[];
  holdings: SyncHolding[];
  investments: SyncInvestment[];
  status: SyncStatus;
  today: string;
}

export interface ReducedPages {
  added: SyncTransaction[];
  modified: SyncTransaction[];
  removed: SyncRemoved[];
  nextCursor: string;
  history: string;
}

export class CursorMoved extends Error {
  override readonly name = "CursorMoved";
  constructor() {
    super("The stored cursor changed during this sync.");
  }
}

export type SyncStep = (step: string) => void;

/** Apply pages in order: a row added on one page can leave on a later one. */
export function reducePages(pages: readonly SyncPage[]): ReducedPages {
  if (!pages.length) throw new Error("A sync needs at least one page");
  const live = new Map<string, SyncTransaction>();
  const born = new Set<string>();
  const gone = new Map<string, SyncRemoved>();
  for (const page of pages) {
    if (typeof page.nextCursor !== "string")
      throw new Error("A page needs a cursor to pass back");
    for (const row of page.removed) {
      checkId(row.providerId, "provider id");
      live.delete(row.providerId);
      born.delete(row.providerId);
      gone.set(row.providerId, row);
    }
    for (const row of page.added) {
      checkTx(row);
      gone.delete(row.providerId);
      live.set(row.providerId, row);
      born.add(row.providerId);
    }
    for (const row of page.modified) {
      checkTx(row);
      gone.delete(row.providerId);
      live.set(row.providerId, row);
    }
  }
  const last = pages.at(-1)!;
  return {
    added: [...born].map((id) => live.get(id)!).filter(Boolean),
    modified: [...live.entries()]
      .filter(([id]) => !born.has(id))
      .map(([, row]) => row),
    removed: [...gone.values()],
    nextCursor: last.nextCursor,
    history: last.history,
  };
}

export function readCursor(
  db: Db,
  connectionId: string,
): {
  cursor: string | null;
  historyComplete: boolean;
  lastSyncAt: string | null;
} {
  ensureCursor(db, connectionId);
  const row = db
    .prepare(
      "SELECT cursor, history_complete historyComplete, last_sync_at lastSyncAt FROM sync_cursors WHERE connection_id=?",
    )
    .get(connectionId) as {
    cursor: string | null;
    historyComplete: number;
    lastSyncAt: string | null;
  };
  return {
    cursor: row.cursor,
    historyComplete: row.historyComplete === 1,
    lastSyncAt: row.lastSyncAt,
  };
}

export function ensureCursor(db: Db, connectionId: string) {
  cached(
    db,
    "INSERT INTO sync_cursors(connection_id) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM sync_cursors WHERE connection_id=?)",
  ).run(connectionId, connectionId);
}

export function recordSyncFailure(
  db: Db,
  connectionId: string,
  reason: string,
) {
  write(db, () => {
    cached(
      db,
      "UPDATE connections SET error=?, connection_state=CASE WHEN connection_state IN ('disconnected','removed','unresolved') THEN connection_state ELSE 'broken' END WHERE id=?",
    ).run(reason, connectionId);
  });
}

/**
 * Writes the reduced update, snapshots and the new cursor together. `onStep`
 * is for tests that kill the process between steps.
 */
export function applySync(db: Db, batch: SyncBatch, onStep?: SyncStep) {
  checkBatch(batch);
  const reduced = reducePages(batch.pages);
  return write(db, () => {
    onStep?.("before-guard");
    ensureCursor(db, batch.connectionId);
    const stored = db
      .prepare("SELECT cursor FROM sync_cursors WHERE connection_id=?")
      .pluck()
      .get(batch.connectionId) as string | null;
    if (!sameCursor(stored, batch.startCursor)) throw new CursorMoved();
    onStep?.("accounts");
    const accounts = saveAccounts(db, batch);
    onStep?.("securities");
    const securities = saveSecurities(db, batch);
    onStep?.("transactions");
    const askIds = applyTransactions(db, batch.connectionId, accounts, reduced);
    onStep?.("holdings");
    saveHoldings(db, batch, accounts, securities);
    onStep?.("investments");
    saveInvestments(db, batch, accounts, securities);
    onStep?.("balances");
    saveBalances(db, batch, accounts);
    onStep?.("status");
    saveStatus(db, batch);
    onStep?.("cursor");
    const historyComplete = reduced.history === "historicalComplete";
    const wrote = db
      .prepare(
        `UPDATE sync_cursors SET cursor=?, revision=revision+1, last_sync_at=?,
         history_complete=CASE WHEN history_complete=1 OR ?=1 THEN 1 ELSE 0 END
         WHERE connection_id=? AND cursor IS ?`,
      )
      .run(
        reduced.nextCursor,
        new Date().toISOString(),
        Number(historyComplete),
        batch.connectionId,
        batch.startCursor,
      );
    if (!wrote.changes) throw new CursorMoved();
    onStep?.("retype");
    if (askIds.length)
      cached(
        db,
        `UPDATE transactions SET pending_ask=1 WHERE id IN (SELECT value FROM json_each(?))`,
      ).run(JSON.stringify(askIds));
    retype(db);
    onStep?.("done");
    return { cursor: reduced.nextCursor, historyComplete };
  });
}

function sameCursor(stored: string | null, start: string | null) {
  return stored === start || (stored == null && start == null);
}

function checkId(value: string, label: string) {
  if (!value) throw new Error(`Missing ${label}`);
}

function cents(value: number | null, label: string) {
  if (value === null) return;
  if (!Number.isSafeInteger(value) || Math.abs(value) > CENTS)
    throw new Error(`${label} must be whole cents`);
}

function date(value: string) {
  monthOf(value);
}

function checkTx(row: SyncTransaction) {
  checkId(row.providerId, "provider id");
  checkId(row.providerAccountId, "account id");
  date(row.date);
  cents(row.amountCents, "Amount");
  if (!row.merchant) throw new Error("Missing merchant");
  if (!row.description) throw new Error("Missing description");
}

function checkBatch(batch: SyncBatch) {
  checkId(batch.connectionId, "connection");
  date(batch.today);
  const accounts = new Set<string>();
  for (const account of batch.accounts) {
    checkId(account.providerAccountId, "account id");
    if (accounts.has(account.providerAccountId))
      throw new Error("Duplicate account id");
    accounts.add(account.providerAccountId);
    cents(account.balanceCents, "Balance");
    cents(account.availableCents, "Available balance");
    cents(account.creditLimitCents, "Credit limit");
    if (account.asOf !== null) date(account.asOf);
  }
  const securities = new Set<string>();
  for (const security of batch.securities) {
    checkId(security.providerSecurityId, "security id");
    if (securities.has(security.providerSecurityId))
      throw new Error("Duplicate security id");
    securities.add(security.providerSecurityId);
  }
  const positions = new Set<string>();
  for (const holding of batch.holdings) {
    const key = holding.providerAccountId + " " + holding.providerSecurityId;
    if (positions.has(key)) throw new Error("Duplicate holding");
    positions.add(key);
    cents(holding.priceCents, "Price");
    cents(holding.valueCents, "Holding value");
    cents(holding.costBasisCents, "Cost basis");
  }
  const invested = new Set<string>();
  for (const row of batch.investments) {
    checkId(row.providerId, "investment id");
    if (invested.has(row.providerId))
      throw new Error("Duplicate investment id");
    invested.add(row.providerId);
    date(row.date);
    cents(row.amountCents, "Investment amount");
    cents(row.priceCents, "Price");
    cents(row.feesCents, "Fees");
  }
}

const uuids = new WeakMap<Db, ReturnType<Db["prepare"]>>();
function uuid(db: Db) {
  let statement = uuids.get(db);
  if (!statement) {
    statement = db.prepare("SELECT uuid7()");
    uuids.set(db, statement);
  }
  return statement.pluck().get() as string;
}

const statements = new WeakMap<Db, Map<string, ReturnType<Db["prepare"]>>>();
function cached(db: Db, text: string): any {
  let map = statements.get(db);
  if (!map) {
    map = new Map();
    statements.set(db, map);
  }
  let statement = map.get(text);
  if (!statement) {
    statement = db.prepare(text);
    map.set(text, statement);
  }
  return statement;
}

function saveAccounts(db: Db, batch: SyncBatch) {
  const existing = db
    .prepare(
      "SELECT id, provider_id providerId, closed_date closedDate FROM accounts WHERE connection_id=? AND deleted_at IS NULL",
    )
    .all(batch.connectionId) as {
    id: string;
    providerId: string | null;
    closedDate: string | null;
  }[];
  const byProvider = new Map(
    existing
      .filter((row) => row.providerId)
      .map((row) => [row.providerId!, row]),
  );
  const seen = new Set<string>();
  const ids = new Map<string, string>();
  const insert = cached(
    db,
    `INSERT INTO accounts(id,connection_id,provider_id,kind,name,mask,currency,
      balance_cents,available_balance_cents,credit_limit_cents,as_of)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const update = cached(
    db,
    `UPDATE accounts SET kind=?, name=?, mask=?, currency=?, balance_cents=?,
      available_balance_cents=?, credit_limit_cents=?, as_of=?
     WHERE id=?`,
  );
  for (const account of batch.accounts) {
    seen.add(account.providerAccountId);
    const found = byProvider.get(account.providerAccountId);
    if (found) {
      update.run(
        account.kind,
        account.name,
        account.mask,
        account.currency,
        account.balanceCents,
        account.availableCents,
        account.creditLimitCents,
        account.asOf,
        found.id,
      );
      ids.set(account.providerAccountId, found.id);
    } else {
      const id = uuid(db);
      insert.run(
        id,
        batch.connectionId,
        account.providerAccountId,
        account.kind,
        account.name,
        account.mask,
        account.currency,
        account.balanceCents,
        account.availableCents,
        account.creditLimitCents,
        account.asOf,
      );
      ids.set(account.providerAccountId, id);
    }
  }
  const close = cached(
    db,
    "UPDATE accounts SET closed_date=? WHERE id=? AND closed_date IS NULL",
  );
  for (const row of existing) {
    if (row.providerId && !seen.has(row.providerId))
      close.run(batch.today, row.id);
  }
  return ids;
}

function saveSecurities(db: Db, batch: SyncBatch) {
  const existing = db
    .prepare(
      "SELECT id, provider_id providerId FROM securities WHERE connection_id=? AND deleted_at IS NULL",
    )
    .all(batch.connectionId) as { id: string; providerId: string }[];
  const byProvider = new Map(existing.map((row) => [row.providerId, row.id]));
  const insert = cached(
    db,
    `INSERT INTO securities(id,connection_id,provider_id,name,ticker,currency,cash_equivalent)
     VALUES(?,?,?,?,?,?,?)`,
  );
  const update = cached(
    db,
    "UPDATE securities SET name=?, ticker=?, currency=?, cash_equivalent=? WHERE id=?",
  );
  const ids = new Map<string, string>();
  for (const security of batch.securities) {
    const found = byProvider.get(security.providerSecurityId);
    if (found) {
      update.run(
        security.name,
        security.ticker,
        security.currency,
        Number(security.cashEquivalent),
        found,
      );
      ids.set(security.providerSecurityId, found);
    } else {
      const id = uuid(db);
      insert.run(
        id,
        batch.connectionId,
        security.providerSecurityId,
        security.name,
        security.ticker,
        security.currency,
        Number(security.cashEquivalent),
      );
      ids.set(security.providerSecurityId, id);
    }
  }
  return ids;
}

interface StoredTx {
  providerId: string;
  providerRow: string;
  txId: string;
  pending: number;
  merchant: string;
  merchantSource: string;
  categoryId: string | null;
  categorySource: string;
  notes: string | null;
  excluded: number;
  reviewed: number;
  spreadMonths: number;
  userType: string | null;
  ruleType: string | null;
  amountCents: number;
  date: string;
  accountId: string;
  description: string;
}

function loadStored(db: Db, connectionId: string) {
  const rows = db
    .prepare(
      `SELECT p.id providerRow, p.provider_id providerId, t.id txId, t.pending,
        t.merchant, t.merchant_source merchantSource, t.category_id categoryId,
        t.category_source categorySource, t.notes, t.excluded, t.reviewed,
        t.spread_months spreadMonths, t.user_type userType, t.rule_type ruleType,
        t.amount_cents amountCents, t.date, t.account_id accountId, t.description
       FROM provider_transactions p
       JOIN transaction_provider_links l
         ON l.provider_transaction_id=p.id AND l.deleted_at IS NULL
       JOIN transactions t ON t.id=l.transaction_id
       WHERE p.connection_id=? AND p.deleted_at IS NULL AND t.deleted_at IS NULL`,
    )
    .all(connectionId) as (StoredTx & { providerId: string })[];
  return new Map(rows.map((row) => [row.providerId, row]));
}

function loadPendingByProvider(db: Db, connectionId: string) {
  const rows = db
    .prepare(
      `SELECT p.id providerRow, p.provider_id providerId, t.id txId, t.pending,
        t.merchant, t.merchant_source merchantSource, t.category_id categoryId,
        t.category_source categorySource, t.notes, t.excluded, t.reviewed,
        t.spread_months spreadMonths, t.user_type userType, t.rule_type ruleType,
        t.amount_cents amountCents, t.date, t.account_id accountId, t.description
       FROM provider_transactions p
       JOIN transaction_provider_links l
         ON l.provider_transaction_id=p.id
       JOIN transactions t ON t.id=l.transaction_id
       WHERE p.connection_id=? AND t.pending=1`,
    )
    .all(connectionId) as StoredTx[];
  return new Map(rows.map((row) => [row.providerId, row]));
}

function applyTransactions(
  db: Db,
  connectionId: string,
  accounts: Map<string, string>,
  reduced: ReducedPages,
) {
  const stored = loadStored(db, connectionId);
  const pendingByProvider = loadPendingByProvider(db, connectionId);
  const now = new Date().toISOString();
  const removedPending: Transaction[] = [];
  const pendingById = new Map<string, StoredTx>();

  const dropProvider = cached(
    db,
    "UPDATE provider_transactions SET deleted_at=? WHERE id=?",
  );
  const dropLink = cached(
    db,
    "UPDATE transaction_provider_links SET deleted_at=? WHERE provider_transaction_id=? AND deleted_at IS NULL",
  );
  const dropTx = cached(
    db,
    "UPDATE transactions SET deleted_at=? WHERE id=? AND deleted_at IS NULL",
  );

  for (const row of reduced.removed) {
    const found = stored.get(row.providerId);
    if (!found) continue;
    dropProvider.run(now, found.providerRow);
    dropLink.run(now, found.providerRow);
    dropTx.run(now, found.txId);
    stored.delete(row.providerId);
    if (found.pending === 1) {
      pendingById.set(found.txId, found);
      removedPending.push(asDomain(found));
    }
  }

  // A bank may send a pending row again after its posted row arrived.
  const settled = cached(
    db,
    `SELECT 1 FROM provider_transactions p WHERE p.connection_id=@connection
       AND p.pending_provider_id=@provider AND p.deleted_at IS NULL
     UNION ALL
     SELECT 1 FROM provider_transactions p
       JOIN transaction_provider_links l ON l.provider_transaction_id=p.id
       JOIN transactions t ON t.pending_transaction_id=l.transaction_id AND t.deleted_at IS NULL
      WHERE p.connection_id=@connection AND p.provider_id=@provider LIMIT 1`,
  );
  const alreadyPosted = (row: SyncTransaction) =>
    row.pending &&
    Boolean(
      settled.get({ connection: connectionId, provider: row.providerId }),
    );

  const addedPosted: { tx: Transaction; pendingProviderId: string | null }[] =
    [];
  for (const row of reduced.added) {
    const accountId = accounts.get(row.providerAccountId);
    if (!accountId)
      throw new Error("Transaction names an account this fetch did not return");
    const existing = stored.get(row.providerId);
    if (existing) {
      updateBankFields(db, existing, row, accountId);
      continue;
    }
    if (alreadyPosted(row)) continue;
    const inserted = insertTransaction(db, connectionId, accountId, row);
    stored.set(row.providerId, inserted);
    if (!row.pending)
      addedPosted.push({
        tx: asDomain(inserted),
        pendingProviderId: row.pendingProviderId,
      });
  }

  for (const row of reduced.modified) {
    const accountId = accounts.get(row.providerAccountId);
    if (!accountId)
      throw new Error("Transaction names an account this fetch did not return");
    const existing = stored.get(row.providerId);
    if (!existing) {
      if (alreadyPosted(row)) continue;
      const inserted = insertTransaction(db, connectionId, accountId, row);
      stored.set(row.providerId, inserted);
      if (!row.pending)
        addedPosted.push({
          tx: asDomain(inserted),
          pendingProviderId: row.pendingProviderId,
        });
      continue;
    }
    updateBankFields(db, existing, row, accountId);
  }

  return carryPending(
    db,
    stored,
    removedPending,
    addedPosted,
    pendingById,
    pendingByProvider,
  );
}

function asDomain(row: StoredTx): Transaction {
  return {
    id: row.txId,
    accountId: row.accountId,
    date: row.date,
    amountCents: row.amountCents,
    merchant: row.merchant,
    pending: row.pending === 1,
    categoryId: row.categoryId,
  };
}

function insertTransaction(
  db: Db,
  connectionId: string,
  accountId: string,
  row: SyncTransaction,
): StoredTx {
  const providerRow = uuid(db);
  const txId = uuid(db);
  cached(
    db,
    "INSERT INTO provider_transactions(id,connection_id,provider_id,payload,pending_provider_id) VALUES(?,?,?,?,?)",
  ).run(
    providerRow,
    connectionId,
    row.providerId,
    JSON.stringify(row.raw),
    row.pendingProviderId,
  );
  cached(
    db,
    `INSERT INTO transactions(id,account_id,date,amount_cents,description,merchant,
      pending,plaid_primary,plaid_detailed) VALUES(?,?,?,?,?,?,?,?,?)`,
  ).run(
    txId,
    accountId,
    row.date,
    row.amountCents,
    row.description,
    row.merchant,
    Number(row.pending),
    row.plaidPrimary,
    row.plaidDetailed,
  );
  cached(
    db,
    "INSERT INTO transaction_provider_links(transaction_id,provider_transaction_id) VALUES(?,?)",
  ).run(txId, providerRow);
  return {
    providerRow,
    txId,
    providerId: row.providerId,
    pending: Number(row.pending),
    merchant: row.merchant,
    merchantSource: "provider",
    categoryId: null,
    categorySource: "none",
    notes: null,
    excluded: 0,
    reviewed: 0,
    spreadMonths: 1,
    userType: null,
    ruleType: null,
    amountCents: row.amountCents,
    date: row.date,
    accountId,
    description: row.description,
  };
}

function updateBankFields(
  db: Db,
  existing: StoredTx,
  row: SyncTransaction,
  accountId: string,
) {
  const merchant = KEEP_SOURCES.has(existing.merchantSource)
    ? existing.merchant
    : row.merchant;
  cached(
    db,
    `UPDATE transactions SET account_id=?, date=?, amount_cents=?, merchant=?,
      pending=?, plaid_primary=?, plaid_detailed=? WHERE id=?`,
  ).run(
    accountId,
    row.date,
    row.amountCents,
    merchant,
    Number(row.pending),
    row.plaidPrimary,
    row.plaidDetailed,
    existing.txId,
  );
  cached(
    db,
    "UPDATE provider_transactions SET payload=?, pending_provider_id=? WHERE id=?",
  ).run(JSON.stringify(row.raw), row.pendingProviderId, existing.providerRow);
  if (existing.amountCents !== row.amountCents)
    adjustSplits(db, existing.txId, row.amountCents);
  existing.amountCents = row.amountCents;
  existing.date = row.date;
  existing.merchant = merchant;
  existing.pending = Number(row.pending);
  existing.accountId = accountId;
}

function adjustSplits(db: Db, txId: string, amountCents: number) {
  const parts = splitState(db, txId);
  if (!parts.length) return;
  const next = reconcileSplits({ id: txId, amountCents }, parts).map((part) =>
    part.id.startsWith("unsaved:") ? { ...part, id: randomUUIDv7() } : part,
  );
  if (!next.length) {
    cached(
      db,
      "UPDATE transaction_splits SET deleted_at=datetime('now') WHERE transaction_id=? AND deleted_at IS NULL",
    ).run(txId);
    return;
  }
  replaceSplits(db, txId, next);
}

function carryPending(
  db: Db,
  stored: Map<string, StoredTx>,
  removedPending: Transaction[],
  addedPosted: { tx: Transaction; pendingProviderId: string | null }[],
  pendingById: Map<string, StoredTx>,
  pendingByProvider: Map<string, StoredTx>,
): string[] {
  for (const row of pendingByProvider.values()) pendingById.set(row.txId, row);
  const replaced = cached(
    db,
    "SELECT 1 FROM transactions WHERE pending_transaction_id=? AND deleted_at IS NULL",
  );
  const byTx = new Map([...stored.values()].map((row) => [row.txId, row]));
  // Rows the bank linked itself are done; only the others are matched below.
  const posted = addedPosted.flatMap((row) => {
    const named = row.pendingProviderId;
    const pending = named
      ? (pendingByProvider.get(named) ?? stored.get(named))
      : undefined;
    const into = byTx.get(row.tx.id);
    if (!pending?.pending || !into || replaced.get(pending.txId))
      return [row.tx];
    copyEdits(db, pending, into);
    return [];
  });
  const gone = cached(db, "SELECT deleted_at FROM transactions WHERE id=?");
  const open = new Map(
    removedPending
      .filter((row) => !replaced.get(row.id))
      .map((row) => [row.id, row]),
  );
  for (const pending of pendingByProvider.values()) {
    if (open.has(pending.txId)) continue;
    if (!gone.pluck().get(pending.txId)) continue;
    if (replaced.get(pending.txId)) continue;
    open.set(pending.txId, { ...asDomain(pending), pending: true });
  }
  if (!open.size) return [];
  const matches = matchPending([...open.values()], posted);
  for (const carry of matches.carry) {
    const from = pendingById.get(carry.pendingId);
    const into = byTx.get(carry.postedId);
    if (!from || !into) continue;
    const already = cached(
      db,
      "SELECT pending_transaction_id FROM transactions WHERE id=?",
    )
      .pluck()
      .get(into.txId);
    if (already === from.txId) continue;
    copyEdits(db, from, into);
  }
  return matches.ask.flatMap((item) => item.candidateIds);
}

function copyEdits(db: Db, from: StoredTx, into: StoredTx) {
  cached(
    db,
    `UPDATE transactions SET
      notes=?, excluded=?, reviewed=?, spread_months=?, user_type=?, rule_type=?,
      pending_transaction_id=?,
      bank_merchant=CASE WHEN ? THEN merchant ELSE bank_merchant END,
      category_id=CASE WHEN ? THEN ? ELSE category_id END,
      category_source=CASE WHEN ? THEN ? ELSE category_source END,
      merchant=CASE WHEN ? THEN ? ELSE merchant END,
      merchant_source=CASE WHEN ? THEN ? ELSE merchant_source END
     WHERE id=?`,
  ).run(
    from.notes,
    from.excluded,
    from.reviewed,
    from.spreadMonths,
    from.userType,
    from.ruleType,
    from.txId,
    Number(KEEP_SOURCES.has(from.merchantSource)),
    Number(KEEP_SOURCES.has(from.categorySource)),
    from.categoryId,
    Number(KEEP_SOURCES.has(from.categorySource)),
    from.categorySource,
    Number(KEEP_SOURCES.has(from.merchantSource)),
    from.merchant,
    Number(KEEP_SOURCES.has(from.merchantSource)),
    from.merchantSource,
    into.txId,
  );
  cached(
    db,
    "UPDATE transaction_tags SET transaction_id=? WHERE transaction_id=? AND deleted_at IS NULL",
  ).run(into.txId, from.txId);
  cached(
    db,
    "UPDATE transaction_splits SET transaction_id=? WHERE transaction_id=? AND deleted_at IS NULL",
  ).run(into.txId, from.txId);
  cached(
    db,
    "UPDATE recurring_occurrences SET matched_transaction_id=? WHERE matched_transaction_id=? AND deleted_at IS NULL",
  ).run(into.txId, from.txId);
  cached(
    db,
    "UPDATE transfer_pairs SET out_id=? WHERE out_id=? AND deleted_at IS NULL",
  ).run(into.txId, from.txId);
  cached(
    db,
    "UPDATE transfer_pairs SET in_id=? WHERE in_id=? AND deleted_at IS NULL",
  ).run(into.txId, from.txId);
  if (from.amountCents !== into.amountCents)
    adjustSplits(db, into.txId, into.amountCents);
}

function saveHoldings(
  db: Db,
  batch: SyncBatch,
  accounts: Map<string, string>,
  securities: Map<string, string>,
) {
  const today = batch.today;
  const keep = new Set<string>();
  const existing = cached(
    db,
    `SELECT id, account_id accountId, security_id securityId FROM holding_snapshots
     WHERE date=? AND deleted_at IS NULL AND account_id IN
     (SELECT id FROM accounts WHERE connection_id=?)`,
  );
  const insert = cached(
    db,
    `INSERT INTO holding_snapshots(id,account_id,date,security_id,quantity,price_cents,value_cents,cost_basis_cents)
     VALUES(?,?,?,?,?,?,?,?)`,
  );
  const update = cached(
    db,
    `UPDATE holding_snapshots SET quantity=?, price_cents=?, value_cents=?, cost_basis_cents=?
     WHERE id=?`,
  );
  const byKey = new Map(
    (
      existing.all(today, batch.connectionId) as {
        id: string;
        accountId: string;
        securityId: string | null;
      }[]
    ).map((row) => [row.accountId + " " + (row.securityId ?? ""), row.id]),
  );
  for (const holding of batch.holdings) {
    const accountId = accounts.get(holding.providerAccountId);
    const securityId = securities.get(holding.providerSecurityId);
    if (!accountId || !securityId)
      throw new Error("Holding names an unknown account or security");
    const key = accountId + " " + securityId;
    keep.add(key);
    const found = byKey.get(key);
    if (found)
      update.run(
        holding.quantity,
        holding.priceCents,
        holding.valueCents,
        holding.costBasisCents,
        found,
      );
    else
      insert.run(
        uuid(db),
        accountId,
        today,
        securityId,
        holding.quantity,
        holding.priceCents,
        holding.valueCents,
        holding.costBasisCents,
      );
  }
  const drop = cached(
    db,
    "UPDATE holding_snapshots SET deleted_at=? WHERE id=?",
  );
  const now = new Date().toISOString();
  for (const [key, id] of byKey) if (!keep.has(key)) drop.run(now, id);
}

function saveInvestments(
  db: Db,
  batch: SyncBatch,
  accounts: Map<string, string>,
  securities: Map<string, string>,
) {
  const existing = db
    .prepare(
      "SELECT id, provider_id providerId FROM investment_transactions WHERE connection_id=? AND deleted_at IS NULL",
    )
    .all(batch.connectionId) as { id: string; providerId: string }[];
  const byProvider = new Map(existing.map((row) => [row.providerId, row.id]));
  const insert = cached(
    db,
    `INSERT INTO investment_transactions(id,account_id,date,security_id,quantity,price_cents,
      connection_id,provider_id,amount_cents,fees_cents,action,name,subtype,payload)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const update = cached(
    db,
    `UPDATE investment_transactions SET account_id=?, date=?, security_id=?, quantity=?,
      price_cents=?, amount_cents=?, fees_cents=?, action=?, name=?, subtype=?, payload=?
     WHERE id=?`,
  );
  for (const row of batch.investments) {
    const accountId = accounts.get(row.providerAccountId);
    if (!accountId)
      throw new Error("Investment names an account this fetch did not return");
    const securityId = row.providerSecurityId
      ? (securities.get(row.providerSecurityId) ?? null)
      : null;
    if (row.providerSecurityId && !securityId)
      throw new Error("Investment names an unknown security");
    const found = byProvider.get(row.providerId);
    const payload = JSON.stringify(row.raw);
    if (found)
      update.run(
        accountId,
        row.date,
        securityId,
        row.quantity,
        row.priceCents,
        row.amountCents,
        row.feesCents,
        row.type,
        row.name,
        row.subtype,
        payload,
        found,
      );
    else
      insert.run(
        uuid(db),
        accountId,
        row.date,
        securityId,
        row.quantity,
        row.priceCents,
        batch.connectionId,
        row.providerId,
        row.amountCents,
        row.feesCents,
        row.type,
        row.name,
        row.subtype,
        payload,
      );
  }
}

function saveBalances(db: Db, batch: SyncBatch, accounts: Map<string, string>) {
  const find = cached(
    db,
    "SELECT id, estimated FROM balance_snapshots WHERE account_id=? AND date=? AND deleted_at IS NULL",
  );
  const update = cached(
    db,
    "UPDATE balance_snapshots SET balance_cents=?, estimated=? WHERE id=?",
  );
  const put = (
    accountId: string,
    day: string,
    balance: number | null,
    estimated: boolean,
  ) => {
    const found = find.get(accountId, day) as
      { id: string; estimated: number } | undefined;
    if (!found) {
      cached(
        db,
        "INSERT INTO balance_snapshots(id,account_id,date,balance_cents,estimated) VALUES(?,?,?,?,?)",
      ).run(uuid(db), accountId, day, balance, Number(estimated));
      return;
    }
    if (estimated && found.estimated === 0) return;
    update.run(balance, Number(estimated), found.id);
  };

  for (const account of batch.accounts) {
    const id = accounts.get(account.providerAccountId)!;
    put(id, batch.today, account.balanceCents, false);
    if (!ESTIMATE_KINDS.has(account.kind) || account.balanceCents === null)
      continue;
    backfill(db, id, batch.today, account.balanceCents, put);
  }
}

function backfill(
  db: Db,
  accountId: string,
  today: string,
  current: number,
  put: (
    accountId: string,
    day: string,
    balance: number | null,
    estimated: boolean,
  ) => void,
) {
  const posted = db
    .prepare(
      `SELECT date, amount_cents amountCents FROM transactions
       WHERE account_id=? AND pending=0 AND deleted_at IS NULL AND voided=0
       ORDER BY date DESC, id DESC`,
    )
    .all(accountId) as { date: string; amountCents: number }[];
  if (!posted.length) return;
  const first = posted.at(-1)!.date;
  const byDay = new Map<string, number>();
  for (const row of posted)
    byDay.set(row.date, (byDay.get(row.date) ?? 0) + row.amountCents);
  let running = current;
  let day = today;
  while (day > first) {
    running -= byDay.get(day) ?? 0;
    day = cached(db, "SELECT date(?, '-1 day')").pluck().get(day) as string;
    put(accountId, day, running, true);
  }
}

function saveStatus(db: Db, batch: SyncBatch) {
  const broken = Boolean(batch.status.error);
  cached(
    db,
    `UPDATE connections SET institution_id=coalesce(?,institution_id),
      name=coalesce(?,name), consent_expires_at=?, error=?,
      connection_state=CASE
        WHEN connection_state IN ('disconnected','removed','unresolved') THEN connection_state
        WHEN ? THEN 'broken' ELSE 'active' END
     WHERE id=?`,
  ).run(
    batch.status.institutionId,
    batch.status.institutionName,
    batch.status.consentExpiresAt,
    batch.status.error,
    Number(broken),
    batch.connectionId,
  );
}
