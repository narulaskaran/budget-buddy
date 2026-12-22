export type Cursor = { key: string | number; id: string };

export class CursorError extends Error {
  constructor() {
    super("Invalid cursor");
  }
}

export function encodeCursor(cursor: Cursor) {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeCursor(raw: string | undefined): Cursor | undefined {
  if (raw === undefined) return;
  try {
    const value = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as Cursor;
    if (
      !value ||
      typeof value.id !== "string" ||
      (typeof value.key !== "string" && typeof value.key !== "number")
    )
      throw new CursorError();
    return { key: value.key, id: value.id };
  } catch (error) {
    if (error instanceof CursorError) throw error;
    throw new CursorError();
  }
}

export function afterCursor(
  cursor: Cursor | undefined,
  keySql: string,
): { sql: string; params: (string | number)[] } {
  if (!cursor) return { sql: "", params: [] };
  return {
    sql: ` AND (${keySql} > ? OR (${keySql} = ? AND id > ?))`,
    params: [cursor.key, cursor.key, cursor.id],
  };
}

export function takePage<T extends { id: string }>(
  rows: T[],
  limit: number,
  keyOf: (row: T) => string | number,
) {
  const extra = rows.length > limit;
  const items = extra ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return {
    items,
    nextCursor:
      extra && last ? encodeCursor({ key: keyOf(last), id: last.id }) : null,
  };
}
