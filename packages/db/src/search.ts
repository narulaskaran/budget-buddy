import type { Db } from "./database.ts";
export function search(db: Db, input: string): string[] {
  const terms = input
    .slice(0, 1024)
    .normalize("NFC")
    .match(/[\p{L}\p{N}]+/gu)
    ?.slice(0, 32);
  if (!terms) return [];
  const query = terms.map((word) => '"' + word + '"*').join(" AND ");
  return db
    .prepare(
      "SELECT id FROM transaction_search WHERE transaction_search MATCH ? LIMIT 100",
    )
    .pluck()
    .all(query) as string[];
}
