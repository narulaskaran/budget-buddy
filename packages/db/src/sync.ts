// Applies one collected bank update. Pages are reduced in the order they
// arrived, then written with the new cursor in a single transaction, and only
// if the stored cursor is still the one the sync started from.
import { randomUUIDv7 } from "node:crypto";
import {
  addDays,
  matchPending,
  monthOf,
  reconcileSplits,
  type Transaction,
} from "@budget-buddy/domain";
import { afterSync } from "./after-sync.ts";
import { write, type Db } from "./database.ts";
import { replaceSplits, splitState } from "./split-store.ts";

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
    const txResult = applyTransactions(
      db,
      batch.connectionId,
      accounts,
      reduced,
    );
    onStep?.("holdings");
    saveHoldings(db, batch, accounts, securities);
    onStep?.("investments");
    saveInvestments(db, batch, accounts, securities);
    onStep?.("balances");
    saveBalances(db, batch, accounts, txResult.touchedDatesByAccount);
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
    if (txResult.askIds.length)
      cached(
        db,
        `UPDATE transactions SET pending_ask=1 WHERE id IN (SELECT value FROM json_each(?)) AND pending_ask=0`,
      ).run(JSON.stringify(txResult.askIds));
    const fullRecurring =
      batch.startCursor === null &&
      txResult.touchedIds.length > 0 &&
      !db.prepare("SELECT 1 FROM recurrings LIMIT 1").get();
    afterSync(
      db,
      {
        transactionIds: txResult.touchedIds,
        merchants: txResult.touchedMerchants,
        fullRecurring,
      },
      batch.today,
      onStep,
    );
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
      `SELECT id, provider_id providerId, closed_date closedDate, kind, name, mask,
        currency, balance_cents balanceCents, available_balance_cents availableCents,
        credit_limit_cents creditLimitCents, as_of asOf
       FROM accounts WHERE connection_id=? AND deleted_at IS NULL`,
    )
    .all(batch.connectionId) as {
    id: string;
    providerId: string | null;
    closedDate: string | null;
    kind: string;
    name: string | null;
    mask: string | null;
    currency: string;
    balanceCents: number | null;
    availableCents: number | null;
    creditLimitCents: number | null;
    asOf: string | null;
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
      if (
        found.kind !== account.kind ||
        found.name !== account.name ||
        found.mask !== account.mask ||
        found.currency !== account.currency ||
        found.balanceCents !== account.balanceCents ||
        found.availableCents !== account.availableCents ||
        found.creditLimitCents !== account.creditLimitCents ||
        found.asOf !== account.asOf
      )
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
    if (row.providerId && !seen.has(row.providerId) && row.closedDate === null)
      close.run(batch.today, row.id);
  }
  return ids;
}

function saveSecurities(db: Db, batch: SyncBatch) {
  const existing = db
    .prepare(
      `SELECT id, provider_id providerId, name, ticker, currency, cash_equivalent cashEquivalent
       FROM securities WHERE connection_id=? AND deleted_at IS NULL`,
    )
    .all(batch.connectionId) as {
    id: string;
    providerId: string;
    name: string | null;
    ticker: string | null;
    currency: string | null;
    cashEquivalent: number;
  }[];
  const byProvider = new Map(existing.map((row) => [row.providerId, row]));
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
    const cashEq = Number(security.cashEquivalent);
    if (found) {
      if (
        found.name !== security.name ||
        found.ticker !== security.ticker ||
        found.currency !== security.currency ||
        found.cashEquivalent !== cashEq
      )
        update.run(
          security.name,
          security.ticker,
          security.currency,
          cashEq,
          found.id,
        );
      ids.set(security.providerSecurityId, found.id);
    } else {
      const id = uuid(db);
      insert.run(
        id,
        batch.connectionId,
        security.providerSecurityId,
        security.name,
        security.ticker,
        security.currency,
        cashEq,
      );
      ids.set(security.providerSecurityId, id);
    }
  }
  return ids;
}

interface StoredTx {
  providerId: string;
  providerRow: string;
  payload: string;
  pendingProviderId: string | null;
  txId: string;
  pending: number;
  merchant: string;
  merchantSource: string;
  bankMerchant: string | null;
  /** What the bank itself called a line since named after its payment. */
  unnamed?: string | null;
  categoryId: string | null;
  categorySource: string;
  notes: string | null;
  notesSource: string;
  excluded: number;
  excludedSource: string;
  reviewed: number;
  reviewedSource: string;
  spreadMonths: number;
  userType: string | null;
  ruleType: string | null;
  amountCents: number;
  date: string;
  accountId: string;
  description: string;
  plaidPrimary: string | null;
  plaidDetailed: string | null;
}

const STORED_COLUMNS = `p.id providerRow, p.provider_id providerId, p.payload,
  p.pending_provider_id pendingProviderId, t.id txId, t.pending,
  t.merchant, t.merchant_source merchantSource, t.bank_merchant bankMerchant,
  (SELECT m.bank_name FROM venmo_matches m WHERE m.transaction_id=t.id) unnamed,
  t.category_id categoryId, t.category_source categorySource,
  t.notes, t.notes_source notesSource, t.excluded, t.excluded_source excludedSource,
  t.reviewed, t.reviewed_source reviewedSource, t.spread_months spreadMonths,
  t.user_type userType, t.rule_type ruleType, t.amount_cents amountCents,
  t.date, t.account_id accountId, t.description,
  t.plaid_primary plaidPrimary, t.plaid_detailed plaidDetailed`;

function loadStored(
  db: Db,
  connectionId: string,
  providerIds: readonly string[],
) {
  if (!providerIds.length) return new Map<string, StoredTx>();
  const rows = db
    .prepare(
      `SELECT ${STORED_COLUMNS}
       FROM json_each(?) j
       CROSS JOIN provider_transactions p
         ON p.connection_id=? AND p.provider_id=j.value AND p.deleted_at IS NULL
       JOIN transaction_provider_links l
         ON l.provider_transaction_id=p.id AND l.deleted_at IS NULL
       JOIN transactions t ON t.id=l.transaction_id AND t.deleted_at IS NULL`,
    )
    .all(JSON.stringify(providerIds), connectionId) as StoredTx[];
  return new Map(rows.map((row) => [row.providerId, row]));
}

function loadNamedPending(
  db: Db,
  connectionId: string,
  providerIds: readonly string[],
) {
  if (!providerIds.length) return new Map<string, StoredTx>();
  const rows = db
    .prepare(
      `SELECT ${STORED_COLUMNS}
       FROM json_each(?) j
       CROSS JOIN provider_transactions p
         ON p.connection_id=? AND p.provider_id=j.value
       JOIN transaction_provider_links l ON l.provider_transaction_id=p.id
       JOIN transactions t ON t.id=l.transaction_id
       WHERE t.pending=1`,
    )
    .all(JSON.stringify(providerIds), connectionId) as StoredTx[];
  return new Map(rows.map((row) => [row.providerId, row]));
}

function loadRemovedPendingInWindow(
  db: Db,
  accountIds: readonly string[],
  minDate: string,
  maxDate: string,
) {
  if (!accountIds.length) return [];
  const from = addDays(minDate, -10);
  const to = addDays(maxDate, 10);
  return db
    .prepare(
      `SELECT ${STORED_COLUMNS}
       FROM transactions t
       JOIN transaction_provider_links l ON l.transaction_id=t.id
       JOIN provider_transactions p ON p.id=l.provider_transaction_id
       WHERE t.account_id IN (SELECT value FROM json_each(?))
         AND t.date>=? AND t.date<=?
         AND t.pending=1 AND t.deleted_at IS NOT NULL
         AND NOT EXISTS(SELECT 1 FROM transactions r
           WHERE r.pending_transaction_id=t.id AND r.deleted_at IS NULL)`,
    )
    .all(JSON.stringify(accountIds), from, to) as StoredTx[];
}

function applyTransactions(
  db: Db,
  connectionId: string,
  accounts: Map<string, string>,
  reduced: ReducedPages,
): {
  askIds: string[];
  touchedIds: string[];
  touchedMerchants: string[];
  touchedDatesByAccount: Map<string, string>;
} {
  const wantedIds = new Set<string>();
  for (const row of reduced.removed) wantedIds.add(row.providerId);
  for (const row of reduced.added) {
    wantedIds.add(row.providerId);
    if (row.pendingProviderId) wantedIds.add(row.pendingProviderId);
  }
  for (const row of reduced.modified) {
    wantedIds.add(row.providerId);
    if (row.pendingProviderId) wantedIds.add(row.pendingProviderId);
  }
  const stored = loadStored(db, connectionId, [...wantedIds]);
  const now = new Date().toISOString();
  const removedPending: Transaction[] = [];
  const pendingById = new Map<string, StoredTx>();
  const removedByProvider = new Map<string, StoredTx>();
  const touchedIds: string[] = [];
  const touchedMerchants = new Set<string>();
  const touchedDatesByAccount = new Map<string, string>();
  const noteDate = (accountId: string, d: string) => {
    const prev = touchedDatesByAccount.get(accountId);
    if (prev === undefined || d < prev) touchedDatesByAccount.set(accountId, d);
  };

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
    touchedMerchants.add(found.merchant);
    if (found.pending === 0) noteDate(found.accountId, found.date);
    if (found.pending === 1) {
      pendingById.set(found.txId, found);
      removedByProvider.set(found.providerId, found);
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
      const oldAccount = existing.accountId;
      const oldDate = existing.date;
      const oldPending = existing.pending;
      const updated = updateBankFields(db, existing, row, accountId);
      if (updated.changed) {
        touchedIds.push(existing.txId);
        touchedMerchants.add(updated.oldMerchant);
        touchedMerchants.add(updated.newMerchant);
        if (oldPending === 0) noteDate(oldAccount, oldDate);
        if (!row.pending) noteDate(accountId, row.date);
      }
      continue;
    }
    if (alreadyPosted(row)) continue;
    const inserted = insertTransaction(db, connectionId, accountId, row);
    stored.set(row.providerId, inserted);
    touchedIds.push(inserted.txId);
    touchedMerchants.add(inserted.merchant);
    if (!row.pending) {
      noteDate(accountId, row.date);
      addedPosted.push({
        tx: asDomain(inserted),
        pendingProviderId: row.pendingProviderId,
      });
    }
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
      touchedIds.push(inserted.txId);
      touchedMerchants.add(inserted.merchant);
      if (!row.pending) {
        noteDate(accountId, row.date);
        addedPosted.push({
          tx: asDomain(inserted),
          pendingProviderId: row.pendingProviderId,
        });
      }
      continue;
    }
    const oldAccount = existing.accountId;
    const oldDate = existing.date;
    const oldPending = existing.pending;
    const updated = updateBankFields(db, existing, row, accountId);
    if (updated.changed) {
      touchedIds.push(existing.txId);
      touchedMerchants.add(updated.oldMerchant);
      touchedMerchants.add(updated.newMerchant);
      if (oldPending === 0) noteDate(oldAccount, oldDate);
      if (!row.pending) noteDate(accountId, row.date);
    }
  }

  const carried = carryPending(
    db,
    connectionId,
    stored,
    removedPending,
    addedPosted,
    pendingById,
    removedByProvider,
  );
  for (const m of carried.merchants) touchedMerchants.add(m);
  return {
    askIds: carried.askIds,
    touchedIds,
    touchedMerchants: [...touchedMerchants],
    touchedDatesByAccount,
  };
}

function asDomain(row: StoredTx): Transaction {
  return {
    id: row.txId,
    accountId: row.accountId,
    date: row.date,
    amountCents: row.amountCents,
    merchant: row.unnamed ?? row.merchant,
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
  const payload = JSON.stringify(row.raw);
  cached(
    db,
    "INSERT INTO provider_transactions(id,connection_id,provider_id,payload,pending_provider_id) VALUES(?,?,?,?,?)",
  ).run(
    providerRow,
    connectionId,
    row.providerId,
    payload,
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
    payload,
    pendingProviderId: row.pendingProviderId,
    pending: Number(row.pending),
    merchant: row.merchant,
    merchantSource: "provider",
    bankMerchant: null,
    categoryId: null,
    categorySource: "none",
    notes: null,
    notesSource: "none",
    excluded: 0,
    excludedSource: "none",
    reviewed: 0,
    reviewedSource: "none",
    spreadMonths: 1,
    userType: null,
    ruleType: null,
    amountCents: row.amountCents,
    date: row.date,
    accountId,
    description: row.description,
    plaidPrimary: row.plaidPrimary,
    plaidDetailed: row.plaidDetailed,
  };
}

/** The one writer allowed to change a description: the bank changed it. */
function withDescriptionUpdate<T>(db: Db, fn: () => T): T {
  cached(db, "UPDATE sync_clock SET bank=1").run();
  try {
    return fn();
  } finally {
    cached(db, "UPDATE sync_clock SET bank=0").run();
  }
}

function updateBankFields(
  db: Db,
  existing: StoredTx,
  row: SyncTransaction,
  accountId: string,
): { changed: boolean; oldMerchant: string; newMerchant: string } {
  const oldMerchant = existing.merchant;
  const keepMerchant = KEEP_SOURCES.has(existing.merchantSource);
  const merchant = keepMerchant ? existing.merchant : row.merchant;
  const bankMerchant = keepMerchant ? row.merchant : existing.bankMerchant;
  const pending = Number(row.pending);
  const descriptionChanged = existing.description !== row.description;
  const txChanged =
    existing.accountId !== accountId ||
    existing.date !== row.date ||
    existing.amountCents !== row.amountCents ||
    existing.merchant !== merchant ||
    existing.bankMerchant !== bankMerchant ||
    descriptionChanged ||
    existing.pending !== pending ||
    existing.plaidPrimary !== row.plaidPrimary ||
    existing.plaidDetailed !== row.plaidDetailed;

  if (txChanged) {
    if (descriptionChanged) {
      withDescriptionUpdate(db, () => {
        // Updating merchant in the same statement fires search_edit so FTS5 picks up the new description.
        db.prepare(
          `UPDATE transactions SET account_id=?, date=?, amount_cents=?, description=?,
            merchant=?, bank_merchant=?, pending=?, plaid_primary=?, plaid_detailed=?
           WHERE id=?`,
        ).run(
          accountId,
          row.date,
          row.amountCents,
          row.description,
          merchant,
          bankMerchant,
          pending,
          row.plaidPrimary,
          row.plaidDetailed,
          existing.txId,
        );
      });
    } else {
      cached(
        db,
        `UPDATE transactions SET account_id=?, date=?, amount_cents=?, merchant=?,
          bank_merchant=?, pending=?, plaid_primary=?, plaid_detailed=? WHERE id=?`,
      ).run(
        accountId,
        row.date,
        row.amountCents,
        merchant,
        bankMerchant,
        pending,
        row.plaidPrimary,
        row.plaidDetailed,
        existing.txId,
      );
    }
    if (existing.amountCents !== row.amountCents)
      adjustSplits(db, existing.txId, row.amountCents);
    existing.amountCents = row.amountCents;
    existing.date = row.date;
    existing.merchant = merchant;
    existing.bankMerchant = bankMerchant;
    existing.description = row.description;
    existing.pending = pending;
    existing.accountId = accountId;
    existing.plaidPrimary = row.plaidPrimary;
    existing.plaidDetailed = row.plaidDetailed;
  }

  const payload = JSON.stringify(row.raw);
  if (
    existing.payload !== payload ||
    existing.pendingProviderId !== row.pendingProviderId
  ) {
    cached(
      db,
      "UPDATE provider_transactions SET payload=?, pending_provider_id=? WHERE id=?",
    ).run(payload, row.pendingProviderId, existing.providerRow);
    existing.payload = payload;
    existing.pendingProviderId = row.pendingProviderId;
  }

  return { changed: txChanged, oldMerchant, newMerchant: merchant };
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
  // The difference is news, whatever was reviewed before.
  if (next.some((part) => part.flagged))
    cached(
      db,
      "UPDATE transactions SET reviewed=0 WHERE id=? AND reviewed=1",
    ).run(txId);
}

function carryPending(
  db: Db,
  connectionId: string,
  stored: Map<string, StoredTx>,
  removedPending: Transaction[],
  addedPosted: { tx: Transaction; pendingProviderId: string | null }[],
  pendingById: Map<string, StoredTx>,
  removedByProvider: Map<string, StoredTx>,
): { askIds: string[]; merchants: string[] } {
  if (!addedPosted.length) return { askIds: [], merchants: [] };
  const replaced = cached(
    db,
    "SELECT 1 FROM transactions WHERE pending_transaction_id=? AND deleted_at IS NULL",
  );
  const byTx = new Map([...stored.values()].map((row) => [row.txId, row]));
  const missingNamed = [
    ...new Set(
      addedPosted
        .map((r) => r.pendingProviderId)
        .filter(
          (id): id is string =>
            Boolean(id) && !removedByProvider.has(id!) && !stored.has(id!),
        ),
    ),
  ];
  const namedPending = loadNamedPending(db, connectionId, missingNamed);
  const merchants: string[] = [];

  // Rows the bank linked itself are done; only the others are matched below.
  const posted = addedPosted.flatMap((row) => {
    const named = row.pendingProviderId;
    const pending = named
      ? (removedByProvider.get(named) ??
        stored.get(named) ??
        namedPending.get(named))
      : undefined;
    const into = byTx.get(row.tx.id);
    if (!pending?.pending || !into || replaced.get(pending.txId))
      return [row.tx];
    copyEdits(db, pending, into);
    merchants.push(pending.merchant, into.merchant);
    return [];
  });
  if (!posted.length) return { askIds: [], merchants };

  const open = new Map(
    removedPending
      .filter((row) => !replaced.get(row.id))
      .map((row) => [row.id, row]),
  );
  let minDate = posted[0]!.date;
  let maxDate = posted[0]!.date;
  const accountIds = new Set<string>();
  for (const p of posted) {
    if (p.date < minDate) minDate = p.date;
    if (p.date > maxDate) maxDate = p.date;
    accountIds.add(p.accountId);
  }
  for (const pending of loadRemovedPendingInWindow(
    db,
    [...accountIds],
    minDate,
    maxDate,
  )) {
    pendingById.set(pending.txId, pending);
    if (open.has(pending.txId)) continue;
    open.set(pending.txId, { ...asDomain(pending), pending: true });
  }
  if (!open.size) return { askIds: [], merchants };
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
    merchants.push(from.merchant, into.merchant);
  }
  return {
    askIds: matches.ask.flatMap((item) => item.candidateIds),
    merchants,
  };
}

function copyEdits(db: Db, from: StoredTx, into: StoredTx) {
  const keepMerchant = KEEP_SOURCES.has(from.merchantSource);
  const keepCategory = KEEP_SOURCES.has(from.categorySource);
  cached(
    db,
    `UPDATE transactions SET
      notes=?, notes_source=?, excluded=?, excluded_source=?,
      reviewed=?, reviewed_source=?, spread_months=?, user_type=?, rule_type=?,
      pending_transaction_id=?,
      bank_merchant=CASE WHEN ? THEN merchant ELSE bank_merchant END,
      category_id=CASE WHEN ? THEN ? ELSE category_id END,
      category_source=CASE WHEN ? THEN ? ELSE category_source END,
      merchant=CASE WHEN ? THEN ? ELSE merchant END,
      merchant_source=CASE WHEN ? THEN ? ELSE merchant_source END
     WHERE id=?`,
  ).run(
    from.notes,
    from.notesSource,
    from.excluded,
    from.excludedSource,
    from.reviewed,
    from.reviewedSource,
    from.spreadMonths,
    from.userType,
    from.ruleType,
    from.txId,
    Number(keepMerchant),
    Number(keepCategory),
    from.categoryId,
    Number(keepCategory),
    from.categorySource,
    Number(keepMerchant),
    from.merchant,
    Number(keepMerchant),
    from.merchantSource,
    into.txId,
  );
  if (keepMerchant) {
    into.bankMerchant = into.merchant;
    into.merchant = from.merchant;
    into.merchantSource = from.merchantSource;
  }
  if (keepCategory) {
    into.categoryId = from.categoryId;
    into.categorySource = from.categorySource;
  }
  into.notes = from.notes;
  into.notesSource = from.notesSource;
  into.excluded = from.excluded;
  into.excludedSource = from.excludedSource;
  into.reviewed = from.reviewed;
  into.reviewedSource = from.reviewedSource;
  into.spreadMonths = from.spreadMonths;
  into.userType = from.userType;
  into.ruleType = from.ruleType;

  cached(
    db,
    "UPDATE transaction_tags SET transaction_id=? WHERE transaction_id=? AND deleted_at IS NULL",
  ).run(into.txId, from.txId);
  cached(
    db,
    `INSERT INTO transaction_tags(transaction_id,tag_id,tag_source,deleted_at)
     SELECT ?, x.tag_id, 'removed', max(x.deleted_at)
     FROM transaction_tags x
     WHERE x.transaction_id=? AND x.tag_source='removed'
       AND NOT EXISTS(SELECT 1 FROM transaction_tags y
         WHERE y.transaction_id=? AND y.tag_id=x.tag_id AND y.deleted_at IS NULL)
       AND NOT EXISTS(SELECT 1 FROM transaction_tags z
         WHERE z.transaction_id=? AND z.tag_id=x.tag_id AND z.tag_source='removed')
     GROUP BY x.tag_id`,
  ).run(into.txId, from.txId, into.txId, into.txId);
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
    "UPDATE scheduled_charges SET matched_transaction_id=? WHERE matched_transaction_id=? AND deleted_at IS NULL",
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
    `SELECT id, account_id accountId, security_id securityId,
      quantity, price_cents priceCents, value_cents valueCents, cost_basis_cents costBasisCents
     FROM holding_snapshots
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
        quantity: string | null;
        priceCents: number | null;
        valueCents: number | null;
        costBasisCents: number | null;
      }[]
    ).map((row) => [row.accountId + " " + (row.securityId ?? ""), row]),
  );
  for (const holding of batch.holdings) {
    const accountId = accounts.get(holding.providerAccountId);
    const securityId = securities.get(holding.providerSecurityId);
    if (!accountId || !securityId)
      throw new Error("Holding names an unknown account or security");
    const key = accountId + " " + securityId;
    keep.add(key);
    const found = byKey.get(key);
    if (found) {
      if (
        found.quantity !== holding.quantity ||
        found.priceCents !== holding.priceCents ||
        found.valueCents !== holding.valueCents ||
        found.costBasisCents !== holding.costBasisCents
      )
        update.run(
          holding.quantity,
          holding.priceCents,
          holding.valueCents,
          holding.costBasisCents,
          found.id,
        );
    } else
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
  for (const [key, row] of byKey) if (!keep.has(key)) drop.run(now, row.id);
}

function saveInvestments(
  db: Db,
  batch: SyncBatch,
  accounts: Map<string, string>,
  securities: Map<string, string>,
) {
  if (!batch.investments.length) return;
  const existing = db
    .prepare(
      `SELECT id, provider_id providerId, account_id accountId, date,
        security_id securityId, quantity, price_cents priceCents,
        amount_cents amountCents, fees_cents feesCents, action, name, subtype, payload
       FROM investment_transactions WHERE connection_id=? AND deleted_at IS NULL`,
    )
    .all(batch.connectionId) as {
    id: string;
    providerId: string;
    accountId: string;
    date: string;
    securityId: string | null;
    quantity: string | null;
    priceCents: number | null;
    amountCents: number;
    feesCents: number | null;
    action: string | null;
    name: string | null;
    subtype: string | null;
    payload: string | null;
  }[];
  const byProvider = new Map(existing.map((row) => [row.providerId, row]));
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
    if (found) {
      if (
        found.accountId !== accountId ||
        found.date !== row.date ||
        found.securityId !== securityId ||
        found.quantity !== row.quantity ||
        found.priceCents !== row.priceCents ||
        found.amountCents !== row.amountCents ||
        found.feesCents !== row.feesCents ||
        found.action !== row.type ||
        found.name !== row.name ||
        found.subtype !== row.subtype ||
        found.payload !== payload
      )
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
          found.id,
        );
    } else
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

function saveBalances(
  db: Db,
  batch: SyncBatch,
  accounts: Map<string, string>,
  touchedDatesByAccount: ReadonlyMap<string, string>,
) {
  const loadExisting = cached(
    db,
    `SELECT id, date, balance_cents balanceCents, estimated
     FROM balance_snapshots WHERE account_id=? AND deleted_at IS NULL`,
  );
  const insert = cached(
    db,
    "INSERT INTO balance_snapshots(id,account_id,date,balance_cents,estimated) VALUES(?,?,?,?,?)",
  );
  const update = cached(
    db,
    "UPDATE balance_snapshots SET balance_cents=?, estimated=? WHERE id=?",
  );

  for (const account of batch.accounts) {
    const id = accounts.get(account.providerAccountId)!;
    const byDay = new Map(
      (
        loadExisting.all(id) as {
          id: string;
          date: string;
          balanceCents: number | null;
          estimated: number;
        }[]
      ).map((row) => [row.date, row]),
    );
    const prevToday = byDay.get(batch.today);
    const put = (day: string, balance: number | null, estimated: boolean) => {
      const est = Number(estimated);
      const found = byDay.get(day);
      if (!found) {
        const snapId = uuid(db);
        insert.run(snapId, id, day, balance, est);
        byDay.set(day, {
          id: snapId,
          date: day,
          balanceCents: balance,
          estimated: est,
        });
        return;
      }
      if (estimated && found.estimated === 0) return;
      if (found.balanceCents === balance && found.estimated === est) return;
      update.run(balance, est, found.id);
      found.balanceCents = balance;
      found.estimated = est;
    };

    put(batch.today, account.balanceCents, false);
    if (!ESTIMATE_KINDS.has(account.kind) || account.balanceCents === null)
      continue;
    const minTouched = touchedDatesByAccount.get(id);
    if (
      !minTouched &&
      prevToday?.estimated === 0 &&
      prevToday.balanceCents === account.balanceCents &&
      byDay.size > 1
    )
      continue;
    backfill(db, id, batch.today, account.balanceCents, byDay, minTouched, put);
  }
}

function backfill(
  db: Db,
  accountId: string,
  today: string,
  current: number,
  byDay: ReadonlyMap<
    string,
    { id: string; date: string; balanceCents: number | null; estimated: number }
  >,
  minTouched: string | undefined,
  put: (day: string, balance: number | null, estimated: boolean) => void,
) {
  const first = cached(
    db,
    `SELECT min(date) FROM transactions
     WHERE account_id=? AND pending=0 AND deleted_at IS NULL AND voided=0`,
  )
    .pluck()
    .get(accountId) as string | null;
  if (!first || first >= today) return;
  /** What the bank said for a day beats walking back past it. */
  const said = (day: string, walked: number) => {
    const snap = byDay.get(day);
    return snap?.estimated === 0 && snap.balanceCents !== null
      ? snap.balanceCents
      : walked;
  };

  // When earlier snapshots already reach `first`, check if walking back only to
  // the snapshot right before `minTouched` lands on that snapshot's balance.
  if (byDay.has(first)) {
    const cutoff = minTouched ?? today;
    let anchor: { date: string; balanceCents: number } | undefined;
    for (const snap of byDay.values()) {
      if (
        snap.date < cutoff &&
        snap.date >= first &&
        snap.balanceCents !== null &&
        (!anchor || snap.date > anchor.date)
      )
        anchor = { date: snap.date, balanceCents: snap.balanceCents };
    }
    if (anchor) {
      const recent = cached(
        db,
        `SELECT date, sum(amount_cents) sumCents FROM transactions
         WHERE account_id=? AND date>? AND date<=? AND pending=0 AND deleted_at IS NULL AND voided=0
         GROUP BY date`,
      ).all(accountId, anchor.date, today) as {
        date: string;
        sumCents: number;
      }[];
      const deltaByDay = new Map<string, number>();
      for (const row of recent) deltaByDay.set(row.date, row.sumCents);
      let running = current;
      let day = today;
      const pending: [string, number][] = [];
      while (day > anchor.date) {
        running -= deltaByDay.get(day) ?? 0;
        day = addDays(day, -1);
        running = said(day, running);
        pending.push([day, running]);
      }
      if (running === anchor.balanceCents) {
        for (const [d, bal] of pending) put(d, bal, true);
        return;
      }
    }
  }

  const posted = cached(
    db,
    `SELECT date, sum(amount_cents) sumCents FROM transactions
     WHERE account_id=? AND pending=0 AND deleted_at IS NULL AND voided=0
     GROUP BY date`,
  ).all(accountId) as { date: string; sumCents: number }[];
  if (!posted.length) return;
  const deltaByDay = new Map<string, number>();
  for (const row of posted) deltaByDay.set(row.date, row.sumCents);
  let running = current;
  let day = today;
  while (day > first) {
    running -= deltaByDay.get(day) ?? 0;
    day = addDays(day, -1);
    running = said(day, running);
    put(day, running, true);
  }
}

function saveStatus(db: Db, batch: SyncBatch) {
  const broken = Boolean(batch.status.error);
  const current = cached(
    db,
    "SELECT institution_id institutionId, name, consent_expires_at consentExpiresAt, error, connection_state state FROM connections WHERE id=?",
  ).get(batch.connectionId) as
    | {
        institutionId: string | null;
        name: string | null;
        consentExpiresAt: string | null;
        error: string | null;
        state: string;
      }
    | undefined;
  const nextState =
    current && ["disconnected", "removed", "unresolved"].includes(current.state)
      ? current.state
      : broken
        ? "broken"
        : "active";
  if (
    current &&
    (batch.status.institutionId ?? current.institutionId) ===
      current.institutionId &&
    (batch.status.institutionName ?? current.name) === current.name &&
    current.consentExpiresAt === batch.status.consentExpiresAt &&
    current.error === batch.status.error &&
    current.state === nextState
  )
    return;
  cached(
    db,
    `UPDATE connections SET institution_id=coalesce(?,institution_id),
      name=coalesce(?,name), consent_expires_at=?, error=?,
      connection_state=? WHERE id=?`,
  ).run(
    batch.status.institutionId,
    batch.status.institutionName,
    batch.status.consentExpiresAt,
    batch.status.error,
    nextState,
    batch.connectionId,
  );
}
