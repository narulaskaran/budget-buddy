import { randomUUIDv7 } from "node:crypto";
import { daysBetween } from "@budget-buddy/domain";
import { edit, type Actor } from "./audit.ts";
import type { Db } from "./database.ts";
import { write } from "./database.ts";
import { afterCursor, decodeCursor, takePage, type Cursor } from "./cursor.ts";
import { VENMO_ACCOUNT } from "./payment-sql.ts";

export type Page = { cursor?: string; limit: number };

export const ACCOUNT_KINDS = [
  "checking",
  "savings",
  "cash",
  "credit",
  "loan",
  "investment",
  "property",
  "other",
] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export class AccountError extends Error {
  status: number;
  fields?: Record<string, string>;
  constructor(
    status: number,
    message: string,
    fields?: Record<string, string>,
  ) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

export type AccountRow = {
  id: string;
  connectionId: string | null;
  kind: string;
  name: string | null;
  userName: string | null;
  displayName: string | null;
  closedDate: string | null;
  hidden: boolean;
  manual: boolean;
  mask: string | null;
  currency: string;
  balanceCents: number | null;
  availableBalanceCents: number | null;
  creditLimitCents: number | null;
  utilisation: number | null;
  asOf: string | null;
  estimated: boolean;
};

export type AccountListQuery = Page & {
  includeClosed?: boolean;
  includeHidden?: boolean;
};

const accountSelect = `SELECT a.id, a.connection_id AS connectionId, a.kind, a.name,
  a.user_name AS userName, a.closed_date AS closedDate, a.hidden, a.mask, a.currency,
  a.balance_cents AS balanceCents, a.available_balance_cents AS availableBalanceCents,
  a.credit_limit_cents AS creditLimitCents, a.as_of AS asOf,
  COALESCE((
    SELECT s.estimated FROM balance_snapshots s
    WHERE s.account_id = a.id AND s.deleted_at IS NULL
    ORDER BY s.date DESC LIMIT 1
  ), 0) AS estimated
  FROM accounts a WHERE a.deleted_at IS NULL`;

const pageSelect = `SELECT id, connection_id AS connectionId, kind, name,
  user_name AS userName, closed_date AS closedDate, mask, currency,
  balance_cents AS balanceCents, available_balance_cents AS availableBalanceCents,
  credit_limit_cents AS creditLimitCents, as_of AS asOf
  FROM accounts WHERE deleted_at IS NULL`;

export function accountPageSql(cursor: boolean) {
  const after = afterCursor(cursor ? { key: "x", id: "x" } : undefined, "id");
  return pageSelect + after.sql + " ORDER BY id LIMIT ?";
}

export function listAccounts(db: Db, page: AccountListQuery) {
  const cursor = decodeCursor(page.cursor, "string");
  const after = afterCursor(cursor, "id");
  const filters = listFilters(page);
  const sql =
    accountSelect + filters.sql + after.sql + " ORDER BY a.id LIMIT ?";
  const rows = db
    .prepare(sql)
    .all(...filters.params, ...after.params, page.limit + 1) as RawAccount[];
  const mapped = rows.map(present);
  return takePage(mapped, page.limit, (row) => row.id);
}

/** Accounts by kind, for their balances. Venmo has none, so it isn't among them. */
export function listAccountGroups(
  db: Db,
  query: { includeClosed?: boolean; includeHidden?: boolean } = {},
) {
  const filters = listFilters(query);
  const rows = (
    db
      .prepare(
        accountSelect + filters.sql + " AND a.id <> ? ORDER BY a.kind, a.id",
      )
      .all(...filters.params, VENMO_ACCOUNT) as RawAccount[]
  ).map(present);
  const groups = ACCOUNT_KINDS.map((kind) => ({
    kind,
    items: rows.filter((row) => row.kind === kind),
  })).filter((group) => group.items.length);
  const notice = currencyNotice(rows);
  return { groups, notice };
}

export function getAccount(db: Db, id: string) {
  const row = db.prepare(accountSelect + " AND a.id = ?").get(id) as
    RawAccount | undefined;
  if (!row) throw new AccountError(404, "That account does not exist.");
  return present(row);
}

export type ManualAccountInput = {
  kind: AccountKind;
  name: string;
  currency?: string;
  balanceCents?: number | null;
  asOf?: string | null;
  creditLimitCents?: number | null;
};

export type AccountPatch = {
  userName?: string | null;
  hidden?: boolean;
  closed?: boolean;
  closedDate?: string | null;
  name?: string;
  kind?: AccountKind;
  currency?: string;
  creditLimitCents?: number | null;
};

const user: Actor = { actor: "user" };

export function createManualAccount(
  db: Db,
  input: ManualAccountInput,
  today: string,
) {
  const name = requireName(input.name);
  const kind = requireKind(input.kind);
  const currency = requireCurrency(input.currency ?? "USD");
  const asOf = input.asOf ?? (input.balanceCents !== undefined ? today : null);
  if (asOf) requireDate(asOf, "asOf");
  if (input.balanceCents !== undefined && input.balanceCents !== null)
    requireCents(input.balanceCents, "balanceCents");
  if (input.creditLimitCents !== undefined && input.creditLimitCents !== null)
    requireCents(input.creditLimitCents, "creditLimitCents");
  const id = randomUUIDv7();
  return write(db, () => {
    const changes: Parameters<typeof edit>[2] = [
      {
        entity: "accounts",
        rowId: id,
        create: {
          kind,
          name,
          currency,
          balance_cents: input.balanceCents ?? null,
          as_of: asOf,
          credit_limit_cents: input.creditLimitCents ?? null,
          hidden: 0,
        },
      },
    ];
    if (input.balanceCents !== undefined && asOf)
      changes.push({
        entity: "balance_snapshots",
        rowId: randomUUIDv7(),
        create: {
          account_id: id,
          date: asOf,
          balance_cents: input.balanceCents,
          estimated: 0,
        },
      });
    const batch = edit(db, user, changes);
    return { account: getAccount(db, id), batch };
  });
}

export function updateAccount(
  db: Db,
  id: string,
  patch: AccountPatch,
  today: string,
) {
  const current = loadRaw(db, id);
  const changes: {
    entity: string;
    rowId: string;
    field: string;
    value: string | number | null;
  }[] = [];
  const manual = current.connectionId === null;
  if (patch.userName !== undefined) {
    const userName =
      patch.userName === null ? null : requireName(patch.userName, "userName");
    changes.push({
      entity: "accounts",
      rowId: id,
      field: "user_name",
      value: userName,
    });
  }
  if (patch.hidden !== undefined)
    changes.push({
      entity: "accounts",
      rowId: id,
      field: "hidden",
      value: patch.hidden ? 1 : 0,
    });
  if (patch.closed !== undefined || patch.closedDate !== undefined) {
    if (patch.closed === true && patch.closedDate === null)
      throw new AccountError(400, "Check the highlighted fields.", {
        closedDate: "Send a close date, or set closed to false to reopen.",
      });
    const closedDate =
      patch.closed === false || patch.closedDate === null
        ? null
        : (patch.closedDate ?? (patch.closed ? today : current.closedDate));
    if (closedDate) requireDate(closedDate, "closedDate");
    changes.push({
      entity: "accounts",
      rowId: id,
      field: "closed_date",
      value: closedDate,
    });
  }
  const bankFields = ["name", "kind", "currency", "creditLimitCents"] as const;
  for (const field of bankFields) {
    if (patch[field] === undefined) continue;
    if (!manual)
      throw new AccountError(400, "Bank data cannot be overwritten.", {
        [field]: "This field comes from the bank.",
      });
  }
  if (manual && patch.name !== undefined) {
    changes.push({
      entity: "accounts",
      rowId: id,
      field: "name",
      value: requireName(patch.name),
    });
  }
  if (manual && patch.kind !== undefined)
    changes.push({
      entity: "accounts",
      rowId: id,
      field: "kind",
      value: requireKind(patch.kind),
    });
  if (manual && patch.currency !== undefined)
    changes.push({
      entity: "accounts",
      rowId: id,
      field: "currency",
      value: requireCurrency(patch.currency),
    });
  if (manual && patch.creditLimitCents !== undefined) {
    if (patch.creditLimitCents !== null)
      requireCents(patch.creditLimitCents, "creditLimitCents");
    changes.push({
      entity: "accounts",
      rowId: id,
      field: "credit_limit_cents",
      value: patch.creditLimitCents,
    });
  }
  if (!changes.length)
    throw new AccountError(400, "Check the highlighted fields.", {
      request: "Send at least one change.",
    });
  return write(db, () => {
    const batch = edit(db, user, changes);
    return { account: getAccount(db, id), batch };
  });
}

export function setManualBalance(
  db: Db,
  id: string,
  input: { date: string; balanceCents: number | null },
) {
  const current = loadRaw(db, id);
  if (current.connectionId !== null)
    throw new AccountError(400, "Bank data cannot be overwritten.", {
      balanceCents: "This balance comes from the bank.",
    });
  requireDate(input.date, "date");
  if (input.balanceCents !== null)
    requireCents(input.balanceCents, "balanceCents");
  return write(db, () => {
    const existing = db
      .prepare(
        "SELECT id FROM balance_snapshots WHERE account_id=? AND date=? AND deleted_at IS NULL",
      )
      .pluck()
      .get(id, input.date) as string | undefined;
    const changes: Parameters<typeof edit>[2] = existing
      ? [
          {
            entity: "balance_snapshots",
            rowId: existing,
            field: "balance_cents",
            value: input.balanceCents,
          },
          {
            entity: "balance_snapshots",
            rowId: existing,
            field: "estimated",
            value: 0,
          },
        ]
      : [
          {
            entity: "balance_snapshots",
            rowId: randomUUIDv7(),
            create: {
              account_id: id,
              date: input.date,
              balance_cents: input.balanceCents,
              estimated: 0,
            },
          },
        ];
    const pendingDate = input.date;
    const pendingBalance = input.balanceCents;
    const latest = db
      .prepare(
        "SELECT date, balance_cents FROM balance_snapshots WHERE account_id=? AND deleted_at IS NULL ORDER BY date DESC LIMIT 1",
      )
      .get(id) as { date: string; balance_cents: number | null } | undefined;
    const nextLatest =
      !latest || pendingDate >= latest.date
        ? { date: pendingDate, balance_cents: pendingBalance }
        : latest;
    changes.push(
      {
        entity: "accounts",
        rowId: id,
        field: "balance_cents",
        value: nextLatest.balance_cents,
      },
      {
        entity: "accounts",
        rowId: id,
        field: "as_of",
        value: nextLatest.date,
      },
    );
    const batch = edit(db, user, changes);
    return { account: getAccount(db, id), batch };
  });
}

type RawAccount = {
  id: string;
  connectionId: string | null;
  kind: string;
  name: string | null;
  userName: string | null;
  closedDate: string | null;
  hidden: number | boolean;
  mask: string | null;
  currency: string;
  balanceCents: number | null;
  availableBalanceCents: number | null;
  creditLimitCents: number | null;
  asOf: string | null;
  estimated: number | boolean;
};

function present(row: RawAccount): AccountRow {
  return {
    id: row.id,
    connectionId: row.connectionId,
    kind: row.kind,
    name: row.name,
    userName: row.userName,
    displayName: row.userName ?? row.name,
    closedDate: row.closedDate,
    hidden: Boolean(row.hidden),
    manual: row.connectionId === null,
    mask: row.mask,
    currency: row.currency,
    balanceCents: row.balanceCents,
    availableBalanceCents: row.availableBalanceCents,
    creditLimitCents: row.creditLimitCents,
    utilisation: cardUtilisation(
      row.kind,
      row.balanceCents,
      row.creditLimitCents,
    ),
    asOf: row.asOf,
    estimated: Boolean(row.estimated),
  };
}

export function cardUtilisation(
  kind: string,
  balanceCents: number | null,
  creditLimitCents: number | null,
) {
  if (
    kind !== "credit" ||
    balanceCents === null ||
    creditLimitCents === null ||
    creditLimitCents <= 0
  )
    return null;
  const owed = balanceCents < 0 ? -balanceCents : 0;
  return owed / creditLimitCents;
}

function loadRaw(db: Db, id: string) {
  const row = db.prepare(accountSelect + " AND a.id = ?").get(id) as
    RawAccount | undefined;
  if (!row) throw new AccountError(404, "That account does not exist.");
  return row;
}

function listFilters(query: {
  includeClosed?: boolean;
  includeHidden?: boolean;
}) {
  let sql = "";
  if (query.includeClosed === false) sql += " AND a.closed_date IS NULL";
  if (!query.includeHidden) sql += " AND a.hidden = 0";
  return { sql, params: [] as (string | number)[] };
}

function currencyNotice(rows: AccountRow[]) {
  const foreignAccountIds = rows
    .filter((row) => row.currency !== "USD")
    .map((row) => row.id);
  const unknownAccountIds = rows
    .filter((row) => row.currency === "USD" && row.balanceCents === null)
    .map((row) => row.id);
  return {
    foreignAccountIds,
    unknownAccountIds,
    foreignCurrencies: foreignAccountIds.length > 0,
  };
}

export function requireDate(date: string, field: string) {
  try {
    daysBetween(date, date);
    if (date < "0001-01-01") throw new Error("date");
  } catch {
    throw new AccountError(400, "Check the highlighted fields.", {
      [field]: "Enter a real calendar date.",
    });
  }
}

export function requireCents(value: number, field: string) {
  if (!Number.isInteger(value) || Math.abs(value) > 1_000_000_000_000)
    throw new AccountError(400, "Check the highlighted fields.", {
      [field]: "Enter a whole number of cents.",
    });
}

function requireName(name: string, field = "name") {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 200)
    throw new AccountError(400, "Check the highlighted fields.", {
      [field]: "Enter a name.",
    });
  return trimmed;
}

function requireKind(kind: string): AccountKind {
  if (!ACCOUNT_KINDS.includes(kind as AccountKind))
    throw new AccountError(400, "Check the highlighted fields.", {
      kind: "Enter a valid kind.",
    });
  return kind as AccountKind;
}

function requireCurrency(currency: string) {
  if (!/^[A-Z]{3}$/.test(currency))
    throw new AccountError(400, "Check the highlighted fields.", {
      currency: "Enter a three-letter currency.",
    });
  return currency;
}

export type { Cursor };
