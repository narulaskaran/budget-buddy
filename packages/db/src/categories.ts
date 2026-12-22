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

export function listCategoryGroups(db: Db, page: Page) {
  const cursor = decodeCursor(page.cursor);
  const after = afterCursor(cursor, "position");
  const groups = db
    .prepare(
      `SELECT id, name, emoji, colour, position, excluded
       FROM category_groups WHERE deleted_at IS NULL${after.sql}
       ORDER BY position, id LIMIT ?`,
    )
    .all(...after.params, page.limit + 1) as Omit<
    CategoryGroupRow,
    "categories"
  >[];
  const sliced = takePage(groups, page.limit, (row) => row.position);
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
