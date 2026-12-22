// What a tool sends back: compact JSON in dollars, short enough to read at once.
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/**
 * In characters. Ids and digits take more tokens than words do, so this is
 * about 8,000 tokens at the worst mix of the two.
 */
export const MOST = 16_000;

/** Said back to the agent, so it must tell it what to do instead. */
export class ToolError extends Error {}

export const dollars = (cents: number) => cents / 100;
export const dollarsOr = (cents: number | null | undefined) =>
  cents == null ? null : cents / 100;

export function toCents(amount: number, name: string) {
  const cents = Math.round(amount * 100);
  if (Math.abs(cents - amount * 100) > 1e-6)
    throw new ToolError(`${name}: give whole cents, such as 12.34.`);
  return cents;
}

/** Leaves out what is empty, false or unknown: absent means the usual. */
export function brief<T extends Record<string, unknown>>(row: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(row).filter(
      ([, value]) =>
        value !== null &&
        value !== undefined &&
        value !== false &&
        value !== "" &&
        !(Array.isArray(value) && !value.length),
    ),
  ) as Partial<T>;
}

/** One very long note must not crowd out the rest. */
export const clip = (text: string | null, most: number) =>
  text !== null && text.length > most ? text.slice(0, most) + "…" : text;

export const reply = (value: object): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});

/** How many of `rows` fit beside `head`. One always does. */
function fitting(head: object, rows: readonly object[]) {
  let room = MOST - JSON.stringify(head).length - 200;
  let count = 0;
  for (const row of rows) {
    room -= JSON.stringify(row).length + 1;
    if (room < 0 && count) break;
    count++;
  }
  return count;
}

/** A page of a list that is read whole each time. The cursor is a position. */
export function paged(
  head: object,
  name: string,
  rows: readonly object[],
  cursor: string | undefined,
): CallToolResult {
  const from = cursor === undefined ? 0 : Number(cursor);
  if (!Number.isInteger(from) || from < 0 || (from > 0 && from >= rows.length))
    throw new ToolError(
      "cursor: use the next_cursor of the call before, with the same arguments.",
    );
  const rest = rows.slice(from);
  const count = fitting(head, rest);
  const left = rest.length - count;
  return reply({
    ...head,
    [name]: rest.slice(0, count),
    ...(left > 0 && { more: left, next_cursor: String(from + count) }),
  });
}

/** A page read from the database, cut shorter when its rows are long. */
export function pagedRows<T extends object>(
  head: object,
  name: string,
  rows: readonly T[],
  next: string | null,
  cursorAfter: (index: number) => string,
): CallToolResult {
  const count = fitting(head, rows);
  const cursor = count < rows.length ? cursorAfter(count - 1) : next;
  return reply({
    ...head,
    [name]: rows.slice(0, count),
    ...(cursor && { next_cursor: cursor }),
  });
}
