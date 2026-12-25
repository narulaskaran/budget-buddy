import type { Db } from "./database.ts";
import { STARTED } from "./filters.ts";

/** FTS MATCH text for `input`, or null when it has no searchable terms. */
export function ftsMatch(input: string): {
  query: string | null;
  truncated: boolean;
} {
  const words = input
    .slice(0, 1024)
    .normalize("NFC")
    .toLowerCase()
    .replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1")
    .match(/[\p{L}\p{N}]+/gu);
  const terms = [...new Set(words)];
  const truncated = input.length > 1024 || terms.length > 16;
  if (!terms.length) return { query: null, truncated };
  // A longer prefix already requires every shorter prefix of the same word.
  const query = terms
    .slice(0, 16)
    .filter(
      (word, _, all) =>
        !all.some((other) => other !== word && other.startsWith(word)),
    )
    .map((word) => '"' + word + '"*')
    .join(" AND ");
  return { query, truncated };
}

export function search(db: Db, input: string) {
  const words = input
    .slice(0, 1024)
    .normalize("NFC")
    .toLowerCase()
    .replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1")
    .match(/[\p{L}\p{N}]+/gu);
  const terms = [...new Set(words)];
  const truncated = input.length > 1024 || terms.length > 16;
  if (!terms.length) return { ids: [] as string[], truncated };
  const query = ftsMatch(input).query!;
  // For broad queries the newest 100 may already be the complete page.
  // Exact matches prove prefix matches. Probe only a small rowid range,
  // avoiding expansion of broad prefixes. Any miss falls through to FTS.
  if (terms.length >= 5) {
    const recent = db
      .prepare(
        `SELECT t.rowid,t.id FROM transactions t WHERE t.deleted_at IS NULL AND ${STARTED} ORDER BY t.date DESC,t.id ASC LIMIT 100`,
      )
      .all() as { rowid: number; id: string }[];
    const rows = recent.map((r) => r.rowid);
    const low = Math.min(...rows),
      high = Math.max(...rows);
    if (rows.length === 100 && high - low < 1000) {
      const matches = new Set(
        db
          .prepare(
            "SELECT rowid FROM transaction_search WHERE transaction_search MATCH ? AND rowid BETWEEN ? AND ?",
          )
          .pluck()
          .all(query.replaceAll("*", ""), low, high),
      );
      if (rows.every((id) => matches.has(id)))
        return { ids: recent.map((r) => r.id), truncated };
    }
  }
  const ids = db
    .prepare(
      `SELECT t.id FROM transaction_search JOIN transactions t ON t.rowid=transaction_search.rowid WHERE transaction_search MATCH ? AND ${STARTED} ORDER BY t.date DESC,t.id ASC LIMIT 100`,
    )
    .pluck()
    .all(query) as string[];
  return { ids, truncated };
}
