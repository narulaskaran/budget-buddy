import type { Db } from "./database.ts";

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

export type CategoryRow = {
  id: string;
  groupId: string;
  name: string;
  emoji: string | null;
  colour: string | null;
  position: number;
  excluded: boolean;
  rolloverStartMonth: string | null;
};

export type CategoryGroupRow = {
  id: string;
  name: string;
  emoji: string | null;
  colour: string | null;
  position: number;
  excluded: boolean;
  categories: CategoryRow[];
};

const accountSelect = `SELECT id, connection_id AS connectionId, kind, name,
  user_name AS userName, closed_date AS closedDate, mask, currency,
  balance_cents AS balanceCents, available_balance_cents AS availableBalanceCents,
  credit_limit_cents AS creditLimitCents, as_of AS asOf
  FROM accounts WHERE deleted_at IS NULL`;

export function listAccounts(db: Db, page: Page) {
  const rows = (
    page.cursor
      ? db
          .prepare(accountSelect + " AND id > ? ORDER BY id LIMIT ?")
          .all(page.cursor, page.limit + 1)
      : db.prepare(accountSelect + " ORDER BY id LIMIT ?").all(page.limit + 1)
  ) as AccountRow[];
  return takePage(rows, page.limit);
}

export function listCategoryGroups(db: Db, page: Page) {
  const groups = (
    page.cursor
      ? db
          .prepare(
            `SELECT id, name, emoji, colour, position, excluded
             FROM category_groups WHERE deleted_at IS NULL AND id > ?
             ORDER BY id LIMIT ?`,
          )
          .all(page.cursor, page.limit + 1)
      : db
          .prepare(
            `SELECT id, name, emoji, colour, position, excluded
             FROM category_groups WHERE deleted_at IS NULL
             ORDER BY id LIMIT ?`,
          )
          .all(page.limit + 1)
  ) as Omit<CategoryGroupRow, "categories">[];
  const sliced = takePage(groups, page.limit);
  const ids = sliced.items.map((group) => group.id);
  const categories = ids.length
    ? (db
        .prepare(
          `SELECT id, group_id AS groupId, name, emoji, colour, position, excluded,
                  rollover_start_month AS rolloverStartMonth
           FROM categories WHERE deleted_at IS NULL AND group_id IN (${ids.map(() => "?").join(",")})
           ORDER BY position, id`,
        )
        .all(...ids) as (CategoryRow & { excluded: number | boolean })[])
    : [];
  const byGroup = new Map<string, CategoryRow[]>();
  for (const category of categories) {
    const list = byGroup.get(category.groupId) ?? [];
    list.push({
      ...category,
      excluded: Boolean(category.excluded),
    });
    byGroup.set(category.groupId, list);
  }
  return {
    items: sliced.items.map((group) => ({
      ...group,
      excluded: Boolean(group.excluded),
      categories: byGroup.get(group.id) ?? [],
    })),
    nextCursor: sliced.nextCursor,
  };
}

function takePage<T extends { id: string }>(rows: T[], limit: number) {
  const extra = rows.length > limit;
  const items = extra ? rows.slice(0, limit) : rows;
  return {
    items,
    nextCursor: extra ? (items[items.length - 1]?.id ?? null) : null,
  };
}
