import { splitError } from "@budget-buddy/domain";
import type { Split } from "@budget-buddy/domain";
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
      db.prepare(`INSERT INTO transaction_splits(id,transaction_id,category_id,amount_cents,excluded,flagged,date,payment_id) VALUES(?,?,?,?,?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id,amount_cents=excluded.amount_cents,excluded=excluded.excluded,flagged=excluded.flagged,date=excluded.date,payment_id=excluded.payment_id,deleted_at=NULL WHERE transaction_splits.transaction_id=excluded.transaction_id`);
    for (const p of parts)
      if (
        !put.run(
          p.id,
          id,
          p.categoryId,
          p.amountCents,
          Number(!!p.excluded),
          Number(!!p.flagged),
          p.date ?? null,
          p.paymentId ?? null,
        ).changes
      )
        throw Error("Split belongs to another transaction");
  });
}

/**
 * Whether two states hold the same parts. Undo rewrites rows, so `sync_seq`
 * moves, and changes from before parts had a date or payment don't name them.
 * Older changes list the parts by id, so their order says nothing.
 */
export function sameSplits(a: string, b: string) {
  const byId = (parts: unknown) =>
    Array.isArray(parts)
      ? (parts as Split[]).toSorted((x, y) => (x.id < y.id ? -1 : 1))
      : parts;
  const plain = (state: string) =>
    JSON.stringify(byId(JSON.parse(state) as unknown), (key, value: unknown) =>
      key === "sync_seq" ||
      (value === null && (key === "date" || key === "paymentId"))
        ? undefined
        : value,
    );
  return a === b || plain(a) === plain(b);
}

/** In the order they were saved, which is the order they are shown in. */
export function splitState(db: Db, id: string) {
  return db
    .prepare(
      "SELECT id,transaction_id transactionId,category_id categoryId,amount_cents amountCents,excluded,flagged,date,payment_id paymentId,sync_seq FROM transaction_splits WHERE transaction_id=? AND deleted_at IS NULL ORDER BY rowid",
    )
    .all(id) as Split[];
}
