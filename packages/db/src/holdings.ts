import type { Db } from "./database.ts";
import { decodeCursor, takePage } from "./cursor.ts";
import { AccountError } from "./accounts.ts";
import type { Page } from "./accounts.ts";

export type HoldingRow = {
  id: string;
  accountId: string;
  currency: string;
  securityId: string | null;
  name: string | null;
  ticker: string | null;
  date: string;
  quantity: string | null;
  priceCents: number | null;
  valueCents: number | null;
  costBasisCents: number | null;
  gainCents: number | null;
};

export function listHoldings(
  db: Db,
  query: { accountId?: string; combined?: boolean } = {},
) {
  if (query.accountId) {
    const account = db
      .prepare("SELECT id FROM accounts WHERE id=? AND deleted_at IS NULL")
      .pluck()
      .get(query.accountId);
    if (!account) throw new AccountError(404, "That account does not exist.");
  }
  const rows = latestHoldings(db, query.accountId);
  const items = query.combined ? combine(rows) : rows;
  return { items };
}

export function listInvestmentTransactions(
  db: Db,
  page: Page & { accountId?: string },
) {
  if (page.accountId) {
    const account = db
      .prepare("SELECT id FROM accounts WHERE id=? AND deleted_at IS NULL")
      .pluck()
      .get(page.accountId);
    if (!account) throw new AccountError(404, "That account does not exist.");
  }
  const cursor = decodeCursor(page.cursor, "string");
  const params: (string | number)[] = [];
  let sql = `SELECT t.id, t.account_id AS accountId, t.security_id AS securityId,
      t.date, t.amount_cents AS amountCents, t.fees_cents AS feesCents,
      t.quantity, t.price_cents AS priceCents, t.action,
      s.name AS securityName, s.ticker
    FROM investment_transactions t
    LEFT JOIN securities s ON s.id = t.security_id
    WHERE t.deleted_at IS NULL`;
  if (page.accountId) {
    sql += " AND t.account_id = ?";
    params.push(page.accountId);
  }
  if (cursor) {
    sql += " AND t.date <= ? AND (t.date < ? OR t.id > ?)";
    params.push(String(cursor.key), String(cursor.key), cursor.id);
  }
  sql += " ORDER BY t.date DESC, t.id LIMIT ?";
  const rows = db.prepare(sql).all(...params, page.limit + 1) as {
    id: string;
    accountId: string;
    securityId: string | null;
    date: string;
    amountCents: number;
    feesCents: number | null;
    quantity: string | null;
    priceCents: number | null;
    action: string | null;
    securityName: string | null;
    ticker: string | null;
  }[];
  return takePage(rows, page.limit, (row) => row.date);
}

function latestHoldings(db: Db, accountId?: string) {
  const params: string[] = [];
  let filter = "";
  if (accountId) {
    filter = " AND h.account_id = ?";
    params.push(accountId);
  }
  return (
    db
      .prepare(
        `SELECT h.id, h.account_id AS accountId, a.currency, h.security_id AS securityId,
            h.date, h.quantity, h.price_cents AS priceCents, h.value_cents AS valueCents,
            h.cost_basis_cents AS costBasisCents, s.name, s.ticker
         FROM holding_snapshots h
         JOIN accounts a ON a.id = h.account_id AND a.deleted_at IS NULL
         LEFT JOIN securities s ON s.id = h.security_id
         WHERE h.deleted_at IS NULL
           AND h.date = (
             SELECT MAX(x.date) FROM holding_snapshots x
             WHERE x.account_id = h.account_id AND x.deleted_at IS NULL
           )${filter}
         ORDER BY h.account_id, s.ticker, h.id`,
      )
      .all(...params) as Omit<HoldingRow, "gainCents">[]
  ).map(withGain);
}

function withGain(row: Omit<HoldingRow, "gainCents">): HoldingRow {
  return {
    ...row,
    gainCents:
      row.costBasisCents === null || row.valueCents === null
        ? null
        : row.valueCents - row.costBasisCents,
  };
}

function combine(rows: HoldingRow[]) {
  const groups = new Map<string, HoldingRow[]>();
  for (const row of rows) {
    const key = row.securityId
      ? row.securityId + row.currency
      : "cash:" + row.accountId;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return [...groups.values()].map((list) => {
    const first = list[0]!;
    if (list.length === 1) return first;
    const quantity = sumQuantity(list.map((row) => row.quantity));
    const valueCents = sumKnown(list.map((row) => row.valueCents));
    const costBasisCents = sumKnown(list.map((row) => row.costBasisCents));
    const priceCents = list.every((row) => row.priceCents !== null)
      ? list.every((row) => row.priceCents === first.priceCents)
        ? first.priceCents
        : null
      : null;
    return withGain({
      id: first.id,
      accountId: first.accountId,
      currency: first.currency,
      securityId: first.securityId,
      name: first.name,
      ticker: first.ticker,
      date: list
        .map((row) => row.date)
        .sort()
        .at(-1)!,
      quantity,
      priceCents,
      valueCents,
      costBasisCents,
    });
  });
}

/** One unknown part makes the sum unknown. */
const sumKnown = (values: (number | null)[]) =>
  values.reduce((sum, value) =>
    sum === null || value === null ? null : sum + value,
  ) ?? null;

function sumQuantity(values: (string | null)[]) {
  if (values.some((value) => value === null)) return null;
  let scale = 0;
  for (const value of values) {
    const fraction = value!.split(".")[1] ?? "";
    if (fraction.length > scale) scale = fraction.length;
  }
  let total = 0n;
  for (const value of values) {
    const negative = value!.startsWith("-");
    const [whole = "0", fraction = ""] = value!.replace("-", "").split(".");
    const digits = whole + fraction.padEnd(scale, "0");
    const amount = BigInt(digits || "0");
    total += negative ? -amount : amount;
  }
  const sign = total < 0n ? "-" : "";
  const abs = total < 0n ? -total : total;
  if (scale === 0) return sign + abs.toString();
  const text = abs.toString().padStart(scale + 1, "0");
  const whole = text.slice(0, -scale);
  const fraction = text.slice(-scale).replace(/0+$/, "");
  return sign + whole + (fraction ? "." + fraction : "");
}
