import type { Db } from "./database.ts";
import { afterCursor, decodeCursor, takePage, type Cursor } from "./cursor.ts";

export type Page = { cursor?: string; limit: number };

export type AccountRow = {
  id: string;
  connectionId: string | null;
  kind: string;
  name: string | null;
  userName: string | null;
  closedDate: string | null;
  mask: string | null;
  currency: string;
  balanceCents: number | null;
  availableBalanceCents: number | null;
  creditLimitCents: number | null;
  asOf: string | null;
};

const accountSelect = `SELECT id, connection_id AS connectionId, kind, name,
  user_name AS userName, closed_date AS closedDate, mask, currency,
  balance_cents AS balanceCents, available_balance_cents AS availableBalanceCents,
  credit_limit_cents AS creditLimitCents, as_of AS asOf
  FROM accounts WHERE deleted_at IS NULL`;

export function listAccounts(db: Db, page: Page) {
  const cursor = decodeCursor(page.cursor);
  const after = afterCursor(cursor, "id");
  const rows = db
    .prepare(accountSelect + after.sql + " ORDER BY id LIMIT ?")
    .all(...after.params, page.limit + 1) as AccountRow[];
  return takePage(rows, page.limit, (row) => row.id);
}

export type { Cursor };
