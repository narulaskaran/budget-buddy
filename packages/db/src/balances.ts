import { netWorth, type Account, type AccountKind } from "@budget-buddy/domain";
import type { Db } from "./database.ts";
import { AccountError, requireDate } from "./accounts.ts";

const CURRENCY = "USD";

export type HistoryInterval = "day" | "week" | "month";

export type NetWorthNow = {
  totalCents: number;
  byKind: Record<string, number>;
  unknownAccountIds: string[];
  foreignAccountIds: string[];
  estimated: boolean;
  estimatedAccountIds: string[];
  notice: string | null;
};

export type NetWorthPoint = {
  date: string;
  totalCents: number;
  byKind: Record<string, number>;
  unknownAccountIds: string[];
  foreignAccountIds: string[];
  estimated: boolean;
  estimatedAccountIds: string[];
  joinedAccountIds: string[];
};

type LiveAccount = {
  id: string;
  kind: string;
  currency: string;
  balanceCents: number | null;
  asOf: string | null;
  estimated: number;
};

type Snapshot = {
  accountId: string;
  date: string;
  balanceCents: number | null;
  estimated: number;
};

export function netWorthNow(db: Db): NetWorthNow {
  const accounts = liveAccounts(db);
  const worth = netWorth(
    accounts.map((account): Account => ({
      id: account.id,
      kind: account.kind as AccountKind,
      currency: account.currency,
      balanceCents: account.balanceCents,
    })),
  );
  const estimatedAccountIds = accounts
    .filter(
      (account) =>
        account.currency === CURRENCY &&
        account.balanceCents !== null &&
        account.estimated,
    )
    .map((account) => account.id);
  return {
    totalCents: worth.totalCents,
    byKind: totalsByKind(accounts),
    unknownAccountIds: worth.unknownAccountIds,
    foreignAccountIds: worth.foreignAccountIds,
    estimated: estimatedAccountIds.length > 0,
    estimatedAccountIds,
    notice: noticeText(worth.foreignAccountIds, worth.unknownAccountIds),
  };
}

export function netWorthHistory(
  db: Db,
  query: {
    from?: string;
    to?: string;
    interval?: HistoryInterval;
    today: string;
  },
) {
  const interval = query.interval ?? "day";
  if (!["day", "week", "month"].includes(interval))
    throw new AccountError(400, "Check the highlighted fields.", {
      interval: "Enter day, week or month.",
    });
  const to = query.to ?? query.today;
  requireDate(to, "to");
  if (query.from) requireDate(query.from, "from");
  if (query.from && query.from > to)
    throw new AccountError(400, "Check the highlighted fields.", {
      from: "Enter a start date on or before the end date.",
    });
  const accounts = liveAccounts(db);
  const snapshots = loadSnapshots(db, to, accounts);
  const first = firstKnownDate(accounts, snapshots);
  const foreignAccountIds = accounts
    .filter((account) => account.currency !== CURRENCY)
    .map((account) => account.id);
  const unknownAccountIds = accounts
    .filter(
      (account) =>
        account.currency === CURRENCY && account.balanceCents === null,
    )
    .map((account) => account.id);
  if (!first)
    return {
      interval,
      from: query.from ?? null,
      to,
      points: [] as NetWorthPoint[],
      notice: noticeText(foreignAccountIds, unknownAccountIds),
    };
  const from = query.from && query.from > first ? query.from : first;
  if (from > to)
    return {
      interval,
      from,
      to,
      points: [] as NetWorthPoint[],
      notice: noticeText(foreignAccountIds, unknownAccountIds),
    };
  const days = walkDays(accounts, snapshots, first, from, to);
  const points = bucket(days, interval, to);
  const last = points[points.length - 1];
  return {
    interval,
    from,
    to,
    points,
    notice: noticeText(
      foreignAccountIds,
      last?.unknownAccountIds.length
        ? last.unknownAccountIds
        : unknownAccountIds,
    ),
  };
}

export function listBalances(
  db: Db,
  accountId: string,
  query: { from?: string; to?: string },
) {
  const account = db
    .prepare("SELECT id FROM accounts WHERE id=? AND deleted_at IS NULL")
    .pluck()
    .get(accountId);
  if (!account) throw new AccountError(404, "That account does not exist.");
  if (query.from) requireDate(query.from, "from");
  if (query.to) requireDate(query.to, "to");
  let sql = `SELECT date, balance_cents AS balanceCents, estimated
    FROM balance_snapshots WHERE account_id=? AND deleted_at IS NULL`;
  const params: (string | number)[] = [accountId];
  if (query.from) {
    sql += " AND date >= ?";
    params.push(query.from);
  }
  if (query.to) {
    sql += " AND date <= ?";
    params.push(query.to);
  }
  sql += " ORDER BY date";
  const items = (
    db.prepare(sql).all(...params) as {
      date: string;
      balanceCents: number | null;
      estimated: number;
    }[]
  ).map((row) => ({
    date: row.date,
    balanceCents: row.balanceCents,
    estimated: Boolean(row.estimated),
  }));
  return { items };
}

function liveAccounts(db: Db) {
  return db
    .prepare(
      `SELECT a.id, a.kind, a.currency, a.balance_cents AS balanceCents, a.as_of AS asOf,
        COALESCE((
          SELECT s.estimated FROM balance_snapshots s
          WHERE s.account_id = a.id AND s.deleted_at IS NULL
          ORDER BY s.date DESC LIMIT 1
        ), 0) AS estimated
       FROM accounts a WHERE a.deleted_at IS NULL`,
    )
    .all() as LiveAccount[];
}

const snapshotQuery = new WeakMap<Db, ReturnType<Db["prepare"]>>();

function loadSnapshots(db: Db, to: string, accounts: LiveAccount[]) {
  let statement = snapshotQuery.get(db);
  if (!statement) {
    statement = db.prepare(
      `SELECT account_id, date, balance_cents, estimated
       FROM balance_snapshots WHERE deleted_at IS NULL AND date <= ?
       ORDER BY account_id, date`,
    );
    snapshotQuery.set(db, statement);
  }
  const live = new Set(accounts.map((account) => account.id));
  const byAccount = new Map<string, Snapshot[]>();
  const rows = statement.raw().all(to) as [
    string,
    string,
    number | null,
    number,
  ][];
  for (const [accountId, date, balanceCents, estimated] of rows) {
    if (!live.has(accountId)) continue;
    const list = byAccount.get(accountId) ?? [];
    list.push({ accountId, date, balanceCents, estimated });
    byAccount.set(accountId, list);
  }
  for (const account of accounts) {
    if (!account.asOf || account.asOf > to) continue;
    const list = byAccount.get(account.id) ?? [];
    if (!list.some((row) => row.date === account.asOf)) {
      const inserted = {
        accountId: account.id,
        date: account.asOf,
        balanceCents: account.balanceCents,
        estimated: account.estimated,
      };
      const at = list.findIndex((row) => row.date > account.asOf!);
      if (at === -1) list.push(inserted);
      else list.splice(at, 0, inserted);
      byAccount.set(account.id, list);
    }
  }
  return byAccount;
}

function firstKnownDate(
  accounts: LiveAccount[],
  snapshots: Map<string, Snapshot[]>,
) {
  const usd = new Set(
    accounts
      .filter((account) => account.currency === CURRENCY)
      .map((account) => account.id),
  );
  let first: string | undefined;
  for (const [accountId, list] of snapshots) {
    if (!usd.has(accountId)) continue;
    for (const row of list)
      if (row.balanceCents !== null && (!first || row.date < first))
        first = row.date;
  }
  return first;
}

function walkDays(
  accounts: LiveAccount[],
  snapshots: Map<string, Snapshot[]>,
  start: string,
  from: string,
  to: string,
) {
  const state = accounts.map((account) => ({
    account,
    list: snapshots.get(account.id) ?? [],
    index: 0,
    balanceCents: null as number | null,
    estimated: false,
    joined: false,
  }));
  const points: NetWorthPoint[] = [];
  const empty: string[] = [];
  let dirty = true;
  for (const date of datesBetween(start, to)) {
    const joinedAccountIds: string[] = [];
    for (const row of state) {
      while (row.index < row.list.length && row.list[row.index]!.date <= date) {
        const snap = row.list[row.index]!;
        row.balanceCents = snap.balanceCents;
        row.estimated = Boolean(snap.estimated);
        dirty = true;
        if (!row.joined && snap.balanceCents !== null) {
          row.joined = true;
          if (snap.date === date) joinedAccountIds.push(row.account.id);
        }
        row.index++;
      }
    }
    if (date < from) continue;
    const previous = points[points.length - 1];
    if (!dirty && previous && !joinedAccountIds.length) {
      points.push({
        date,
        totalCents: previous.totalCents,
        byKind: previous.byKind,
        unknownAccountIds: previous.unknownAccountIds,
        foreignAccountIds: previous.foreignAccountIds,
        estimated: previous.estimated,
        estimatedAccountIds: previous.estimatedAccountIds,
        joinedAccountIds: empty,
      });
      continue;
    }
    let totalCents = 0;
    const byKind: Record<string, number> = {};
    const unknownAccountIds: string[] = [];
    const foreignAccountIds: string[] = [];
    const estimatedAccountIds: string[] = [];
    for (const row of state) {
      if (row.account.currency !== CURRENCY) {
        foreignAccountIds.push(row.account.id);
        continue;
      }
      if (row.balanceCents === null) {
        unknownAccountIds.push(row.account.id);
        continue;
      }
      totalCents += row.balanceCents;
      byKind[row.account.kind] =
        (byKind[row.account.kind] ?? 0) + row.balanceCents;
      if (row.estimated) estimatedAccountIds.push(row.account.id);
    }
    points.push({
      date,
      totalCents,
      byKind,
      unknownAccountIds,
      foreignAccountIds,
      estimated: estimatedAccountIds.length > 0,
      estimatedAccountIds,
      joinedAccountIds: joinedAccountIds.length ? joinedAccountIds : empty,
    });
    dirty = false;
  }
  return points;
}

function bucket(days: NetWorthPoint[], interval: HistoryInterval, to: string) {
  if (interval === "day") return days;
  const points: NetWorthPoint[] = [];
  for (let i = 0; i < days.length; i++) {
    const day = days[i]!;
    const next = days[i + 1];
    const end = interval === "week" ? weekEnd(day.date) : monthEnd(day.date);
    if (!next || next.date > end || day.date === to) {
      const start =
        interval === "week" ? weekStart(day.date) : monthStart(day.date);
      const joinedAccountIds = days
        .filter((point) => point.date >= start && point.date <= day.date)
        .flatMap((point) => point.joinedAccountIds);
      points.push({ ...day, joinedAccountIds: [...new Set(joinedAccountIds)] });
    }
  }
  return points;
}

function totalsByKind(
  accounts: { kind: string; currency: string; balanceCents: number | null }[],
) {
  const byKind: Record<string, number> = {};
  for (const account of accounts) {
    if (account.currency !== CURRENCY || account.balanceCents === null)
      continue;
    byKind[account.kind] = (byKind[account.kind] ?? 0) + account.balanceCents;
  }
  return byKind;
}

function noticeText(foreign: string[], unknown: string[]) {
  const parts: string[] = [];
  if (foreign.length)
    parts.push("Accounts in other currencies are left out of totals.");
  if (unknown.length) parts.push("Some balances are unknown.");
  return parts.length ? parts.join(" ") : null;
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function leap(year: number) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function datesBetween(start: string, to: string) {
  const dates: string[] = [];
  for (let date = start; date <= to; date = addDays(date, 1)) dates.push(date);
  return dates;
}

function addDays(date: string, count: number) {
  let year = Number(date.slice(0, 4));
  let month = Number(date.slice(5, 7));
  let day = Number(date.slice(8, 10)) + count;
  while (day > (month === 2 && leap(year) ? 29 : MONTH_DAYS[month - 1]!)) {
    day -= month === 2 && leap(year) ? 29 : MONTH_DAYS[month - 1]!;
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }
  while (day < 1) {
    month--;
    if (month < 1) {
      month = 12;
      year--;
    }
    day += month === 2 && leap(year) ? 29 : MONTH_DAYS[month - 1]!;
  }
  return (
    String(year).padStart(4, "0") +
    "-" +
    String(month).padStart(2, "0") +
    "-" +
    String(day).padStart(2, "0")
  );
}

function weekday(date: string) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function weekStart(date: string) {
  const day = weekday(date);
  const back = day === 0 ? 6 : day - 1;
  return addDays(date, -back);
}

function weekEnd(date: string) {
  return addDays(weekStart(date), 6);
}

function monthStart(date: string) {
  return date.slice(0, 7) + "-01";
}

function monthEnd(date: string) {
  const start = monthStart(date);
  const next = addDays(start.slice(0, 8) + "28", 4).slice(0, 7);
  return addDays(next + "-01", -1);
}
