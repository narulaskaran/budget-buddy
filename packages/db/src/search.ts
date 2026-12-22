import type { Db } from "./database.ts";
export function search(db: Db, input: string): string[] {
  const terms = input
    .slice(0, 1024)
    .normalize("NFC")
    .replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1")
    .match(/[\p{L}\p{N}]+/gu)
    ?.slice(0, 4);
  if (!terms) return [];
  const query = [...new Set(terms)]
    .map((word) => '"' + word + '"*')
    .join(" AND ");
  return db
    .prepare(
      "SELECT t.id FROM transaction_search JOIN transactions t ON t.rowid=transaction_search.rowid WHERE transaction_search MATCH ? ORDER BY t.date DESC LIMIT 100",
    )
    .pluck()
    .all(query) as string[];
}
