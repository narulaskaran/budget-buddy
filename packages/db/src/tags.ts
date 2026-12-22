import { randomUUIDv7 } from "node:crypto";
import { edit, type Actor } from "./audit.ts";
import type { Db } from "./database.ts";
import { afterCursor, decodeCursor, takePage } from "./cursor.ts";
import type { Page } from "./accounts.ts";

export type TagRow = { id: string; name: string };

export class TagError extends Error {
  field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

export function listTags(db: Db, page: Page) {
  const cursor = decodeCursor(page.cursor, "string");
  const after = afterCursor(cursor, "name");
  const rows = db
    .prepare(
      `SELECT id, name FROM tags WHERE deleted_at IS NULL` +
        after.sql +
        " ORDER BY name, id LIMIT ?",
    )
    .all(...after.params, page.limit + 1) as TagRow[];
  return takePage(rows, page.limit, (row) => row.name);
}

export function createTag(
  db: Db,
  name: string,
  actor: Actor = { actor: "user" },
) {
  const trimmed = name.trim();
  if (!trimmed) throw new TagError("name", "Enter a tag name.");
  if (trimmed.length > 80) throw new TagError("name", "That name is too long.");
  const existing = db
    .prepare(
      "SELECT id FROM tags WHERE deleted_at IS NULL AND name=? COLLATE NOCASE",
    )
    .pluck()
    .get(trimmed);
  if (existing) throw new TagError("name", "That tag already exists.");
  const id = randomUUIDv7();
  const batch = edit(db, actor, [
    { entity: "tags", rowId: id, create: { name: trimmed } },
  ]);
  return { id, name: trimmed, batch };
}

export function renameTag(
  db: Db,
  id: string,
  name: string,
  actor: Actor = { actor: "user" },
) {
  const trimmed = name.trim();
  if (!trimmed) throw new TagError("name", "Enter a tag name.");
  if (trimmed.length > 80) throw new TagError("name", "That name is too long.");
  const row = db
    .prepare("SELECT id FROM tags WHERE id=? AND deleted_at IS NULL")
    .get(id);
  if (!row) throw new TagError("id", "That tag does not exist.");
  const clash = db
    .prepare(
      "SELECT id FROM tags WHERE deleted_at IS NULL AND name=? COLLATE NOCASE AND id<>?",
    )
    .get(trimmed, id);
  if (clash) throw new TagError("name", "That tag already exists.");
  const batch = edit(db, actor, [
    { entity: "tags", rowId: id, field: "name", value: trimmed },
  ]);
  return { id, name: trimmed, batch };
}

export function tagsFor(db: Db, transactionIds: readonly string[]) {
  const map = new Map<string, TagRow[]>();
  if (!transactionIds.length) return map;
  const rows = db
    .prepare(
      `SELECT tt.transaction_id AS transactionId, t.id, t.name
 FROM transaction_tags tt JOIN tags t ON t.id=tt.tag_id
 WHERE tt.deleted_at IS NULL AND t.deleted_at IS NULL
 AND tt.transaction_id IN (SELECT value FROM json_each(?))
 ORDER BY t.name, t.id`,
    )
    .all(JSON.stringify(transactionIds)) as (TagRow & {
    transactionId: string;
  })[];
  for (const row of rows) {
    const list = map.get(row.transactionId) ?? [];
    list.push({ id: row.id, name: row.name });
    map.set(row.transactionId, list);
  }
  return map;
}
