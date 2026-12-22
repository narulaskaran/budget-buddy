import { randomUUIDv7 } from "node:crypto";
import { getTableColumns, getTableName } from "drizzle-orm";
import * as schema from "./schema.ts";
import { type Db, write } from "./database.ts";

type Actor = { actor: "user" | "rule" | "agent" | "sync"; actorId?: string };
type Change = {
  entity: string;
  rowId: string;
  field: string;
  value: string | number | null;
};
const allowed = new Map(
  Object.values(schema)
    .filter((t) => "syncSeq" in t)
    .map((t) => [
      getTableName(t) as string,
      Object.values(getTableColumns(t)).map((c) => c.name),
    ]),
);
function read(db: Db, { entity, rowId, field }: Omit<Change, "value">) {
  if (
    (entity === "transaction_splits" &&
      ["amount_cents", "transaction_id", "deleted_at"].includes(field)) ||
    (entity === "transactions" && field === "amount_cents") ||
    !allowed.get(entity)?.includes(field) ||
    ["id", "sync_seq"].includes(field)
  )
    throw Error("Unknown audit field");
  const value = db
    .prepare(`SELECT "${field}" FROM "${entity}" WHERE id=?`)
    .pluck()
    .get(rowId);
  if (value === undefined) throw Error("Missing audit row");
  return value;
}
export function edit(db: Db, who: Actor, changes: Change[]) {
  return write(db, () => {
    const batch = randomUUIDv7();
    db.prepare(
      "INSERT INTO audit_batches(id,actor,actor_id,created_at) VALUES(?,?,?,?)",
    ).run(batch, who.actor, who.actorId ?? null, new Date().toISOString());
    for (const change of changes) {
      const { entity, rowId, field, value } = change;
      const before = read(db, change);
      if (before === value) continue;
      db.prepare(`UPDATE "${entity}" SET "${field}"=? WHERE id=?`).run(
        value,
        rowId,
      );
      db.prepare(
        "INSERT INTO audit_log(batch_id,actor,entity,row_id,field,before,after) VALUES(?,?,?,?,?,?,?)",
      ).run(
        batch,
        who.actor,
        entity,
        rowId,
        field,
        JSON.stringify(before),
        JSON.stringify(read(db, change)),
      );
    }
    return batch;
  });
}
export function undo(db: Db, who: Actor, batch: string) {
  return write(db, () => {
    const owner = db
      .prepare("SELECT actor,actor_id FROM audit_batches WHERE id=?")
      .get(batch) as { actor: string; actor_id: string | null } | undefined;
    if (
      !owner ||
      (who.actor === "agent" &&
        (owner.actor !== "agent" ||
          !who.actorId ||
          who.actorId !== owner.actor_id))
    )
      throw Error("Cannot undo this batch");
    // Even a later edit back to the same value protects the field.
    const rows = db
      .prepare(
        `SELECT entity,row_id rowId,field,before,after FROM audit_log a WHERE batch_id=?
 AND NOT EXISTS(SELECT 1 FROM audit_log b WHERE b.entity=a.entity AND b.row_id=a.row_id AND b.field=a.field AND b.rowid>a.rowid AND b.batch_id<>a.batch_id)
 ORDER BY a.rowid DESC`,
      )
      .all(batch) as (Change & { before: string; after: string })[];
    const changes = new Map<string, Change>();
    const seen = new Set<string>();
    for (const row of rows) {
      const key = JSON.stringify([row.entity, row.rowId, row.field]);
      if (seen.has(key) && !changes.has(key)) continue;
      seen.add(key);
      if (changes.has(key) || JSON.stringify(read(db, row)) === row.after)
        changes.set(key, { ...row, value: JSON.parse(row.before) });
    }
    return edit(db, who, [...changes.values()]);
  });
}
