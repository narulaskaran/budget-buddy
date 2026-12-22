import type { Db } from "./database.ts";
import { afterCursor, decodeCursor, takePage } from "./cursor.ts";
import type { Page } from "./accounts.ts";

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

const firstPage = new WeakMap<Db, ReturnType<Db["prepare"]>>();
const nextPage = new WeakMap<Db, ReturnType<Db["prepare"]>>();
const categoryPage = new WeakMap<Db, Map<number, ReturnType<Db["prepare"]>>>();

export function groupPageSql(cursor: boolean) {
  const after = afterCursor(
    cursor ? { key: 1, id: "x" } : undefined,
    "position",
  );
  return (
    `SELECT id, name, emoji, colour, position, excluded
     FROM category_groups WHERE deleted_at IS NULL` +
    after.sql +
    " ORDER BY position, id LIMIT ?"
  );
}

export function listCategoryGroups(db: Db, page: Page) {
  const cursor = decodeCursor(page.cursor, "number");
  const after = afterCursor(cursor, "position");
  const statement = cursor
    ? cached(nextPage, db, groupPageSql(true))
    : cached(firstPage, db, groupPageSql(false));
  const groups = statement.all(...after.params, page.limit + 1) as Omit<
    CategoryGroupRow,
    "categories"
  >[];
  const sliced = takePage(groups, page.limit, (row) => row.position);
  const ids = sliced.items.map((group) => group.id);
  const categories = ids.length
    ? (categoryStatement(db, ids.length).all(...ids) as (CategoryRow & {
        excluded: number | boolean;
      })[])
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

function cached(
  store: WeakMap<Db, ReturnType<Db["prepare"]>>,
  db: Db,
  sql: string,
) {
  const existing = store.get(db);
  if (existing) return existing;
  const statement = db.prepare(sql);
  store.set(db, statement);
  return statement;
}

function categoryStatement(db: Db, count: number) {
  let byCount = categoryPage.get(db);
  if (!byCount) {
    byCount = new Map();
    categoryPage.set(db, byCount);
  }
  const existing = byCount.get(count);
  if (existing) return existing;
  const statement = db.prepare(
    `SELECT id, group_id AS groupId, name, emoji, colour, position, excluded,
            rollover_start_month AS rolloverStartMonth
     FROM categories WHERE deleted_at IS NULL AND group_id IN (${Array.from({ length: count }, () => "?").join(",")})
     ORDER BY position, id`,
  );
  byCount.set(count, statement);
  return statement;
}
