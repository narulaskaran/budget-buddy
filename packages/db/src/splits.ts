import { splitError } from "../../domain/src/splits.ts";
import type { Split } from "../../domain/src/types.ts";
import { write, type Db } from "./database.ts";

// The sole split writer. Sync can call this after reconcileSplits in its outer
// write. SQLite cannot validate a cross-row sum halfway through replacement.
export function replaceSplits(db: Db, id: string, parts: Split[]) {
  write(db, () => {
    const amountCents = db
      .prepare("SELECT amount_cents FROM transactions WHERE id=?")
      .pluck()
      .get(id);
    if (typeof amountCents !== "number") throw Error("Missing parent");
    const error = splitError({ id, amountCents }, parts);
    if (error) throw Error(error);
    db.prepare(
      "UPDATE transaction_splits SET deleted_at=datetime('now') WHERE transaction_id=? AND deleted_at IS NULL",
    ).run(id);
    const put =
      db.prepare(`INSERT INTO transaction_splits(id,transaction_id,category_id,amount_cents,excluded,flagged) VALUES(?,?,?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id,amount_cents=excluded.amount_cents,excluded=excluded.excluded,flagged=excluded.flagged,deleted_at=NULL WHERE transaction_splits.transaction_id=excluded.transaction_id`);
    for (const p of parts)
      if (
        !put.run(
          p.id,
          id,
          p.categoryId,
          p.amountCents,
          Number(!!p.excluded),
          Number(!!p.flagged),
        ).changes
      )
        throw Error("Split belongs to another transaction");
  });
}
