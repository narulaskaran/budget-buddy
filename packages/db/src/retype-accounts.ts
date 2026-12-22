import type { Db } from "./database.ts";

/**
 * Re-type transactions after an account write, in the same SQLite transaction.
 * Item 5's saved typing is not on this branch; hook it up after rebasing.
 */
export function retypeAfterAccountWrite(db: Db) {
  void db;
}
