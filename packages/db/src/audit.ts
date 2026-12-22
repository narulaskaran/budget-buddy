import { randomUUIDv7 } from "node:crypto";
import { getTableColumns, getTableName } from "drizzle-orm";
import * as schema from "./schema.ts";
import { type Db, write } from "./database.ts";
import { retype } from "./typing.ts";
import { afterUndo, releaseMatch } from "./recurring.ts";

export type Actor = {
  actor: "user" | "rule" | "agent" | "sync";
  actorId?: string;
};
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
// What typing works out. Not anyone's edit, so never written or logged here.
const derived = new Set([
  "transactions.type",
  "transactions.type_reason",
  "transactions.refund_of",
  "transactions.needs_review",
  "transactions.inherits_category",
  "transactions.inherited_category_id",
  "transactions.inherited_excluded",
  "transactions.pair_candidate",
  "transfer_pairs.derived",
]);
function read(db: Db, { entity, rowId, field }: Omit<Change, "value">) {
  if (
    derived.has(entity + "." + field) ||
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

  return value;
}
import { replaceSplits, splitState } from "./split-store.ts";
import type { Split } from "@budget-buddy/domain";
type Creation = {
  entity: string;
  rowId: string;
  create: Record<string, Change["value"]>;
};
type Parts = { entity: "transactions"; rowId: string; parts: Split[] };
type Mutation = Change | Creation | Parts;
// A stored value and who set it are one fact. Undo keeps or reverts both.
const paired: Record<string, Record<string, string>> = {
  transactions: {
    category_id: "category_source",
    category_source: "category_id",
    merchant: "merchant_source",
    merchant_source: "merchant",
  },
};
function pairOf(entity: string, field: string) {
  return paired[entity]?.[field];
}
const creatable = new Set([
  "tags",
  "transaction_tags",
  "rules",
  "transfer_pairs",
  "transaction_provider_links",
  "dashboard_widgets",
  "accounts",
  "balance_snapshots",
  "category_groups",
  "categories",
  "category_provider_keys",
  "group_provider_keys",
  "budget_baselines",
  "budget_overrides",
  "recurrings",
  "recurring_occurrences",
]);
export function edit(db: Db, who: Actor, changes: Mutation[]) {
  return apply(db, who, changes);
}
type Skip = { entity: string; rowId: string; field: string; reason: string };
function apply(db: Db, who: Actor, changes: Mutation[], skipped?: Skip[]) {
  return write(db, () => {
    const batch = randomUUIDv7();
    db.prepare(
      "INSERT INTO audit_batches(id,actor,actor_id,created_at) VALUES(?,?,?,?)",
    ).run(batch, who.actor, who.actorId ?? null, new Date().toISOString());
    const log = db.prepare(
      "INSERT INTO audit_log(batch_id,actor,entity,row_id,field,before,after) VALUES(?,?,?,?,?,?,?)",
    );
    const creations: Creation[] = [];
    function applyOne(change: Mutation) {
      const { entity, rowId } = change;
      function record(field: string, before: unknown, after: unknown) {
        log.run(
          batch,
          who.actor,
          entity,
          rowId,
          field,
          JSON.stringify(before),
          JSON.stringify(after),
        );
      }
      if ("create" in change) {
        const fields = Object.keys(change.create);
        if (
          !creatable.has(entity) ||
          fields.some(
            (f) =>
              !allowed.get(entity)?.includes(f) ||
              derived.has(entity + "." + f) ||
              ["id", "sync_seq", "deleted_at"].includes(f),
          )
        )
          throw Error("Unknown creation field");
        const names = ["id", ...fields];
        db.prepare(
          `INSERT INTO "${entity}" (${names.map((n) => '"' + n + '"')}) VALUES(${names.map(() => "?")})`,
        ).run(rowId, ...Object.values(change.create));
        const row = db
          .prepare(`SELECT * FROM "${entity}" WHERE id=?`)
          .get(rowId) as Record<string, unknown>;
        for (const field of fields) record(field, null, row[field]);
        creations.push(change);
      } else if ("parts" in change) {
        // One logical field: partial undo would violate conservation of cents.
        const before = splitState(db, rowId);
        if (change.parts.length) replaceSplits(db, rowId, change.parts);
        else
          db.prepare(
            "UPDATE transaction_splits SET deleted_at=datetime('now') WHERE transaction_id=? AND deleted_at IS NULL",
          ).run(rowId);
        record("$splits", before, splitState(db, rowId));
      } else {
        const before = read(db, change);
        if (before === undefined) throw Error("Missing audit row");
        const mate = pairOf(entity, change.field);
        const mateBefore = mate
          ? read(db, { entity, rowId, field: mate })
          : undefined;
        if (before === change.value) return;
        db.prepare(`UPDATE "${entity}" SET "${change.field}"=? WHERE id=?`).run(
          change.value,
          rowId,
        );
        record(change.field, before, read(db, change));
        if (mate) {
          const mateAfter = read(db, { entity, rowId, field: mate });
          if (mateAfter !== mateBefore) record(mate, mateBefore, mateAfter);
          else
            log.run(
              batch,
              who.actor,
              entity,
              rowId,
              mate,
              JSON.stringify(mateBefore),
              JSON.stringify(mateAfter),
            );
        }
      }
    }
    for (const change of changes) {
      if (!skipped) {
        applyOne(change);
        continue;
      }
      // Undo gets a savepoint per field or complete split set. Only conflicts
      // with existing data may be skipped. Storage failures abort the batch.
      try {
        write(db, () => applyOne(change));
      } catch (error) {
        if (!(
          error instanceof Error &&
          "code" in error &&
          String(error.code).startsWith("SQLITE_CONSTRAINT_")
        ))
          throw error;
        skipped.push({
          entity: change.entity,
          rowId: change.rowId,
          field: "field" in change ? change.field : "$splits",
          reason: "conflict with current data",
        });
      }
    }
    // Capture each creation after all edits in this batch, in creation order.
    for (const { entity, rowId } of creations) {
      const seq = db
        .prepare(`SELECT sync_seq FROM "${entity}" WHERE id=?`)
        .pluck()
        .get(rowId);
      log.run(
        batch,
        who.actor,
        entity,
        rowId,
        "$created",
        "null",
        JSON.stringify(seq),
      );
    }
    // So that an edit or an undo never leaves stale types, pairs or refunds.
    retype(db);
    return batch;
  });
}
export function undo(
  db: Db,
  who: Actor,
  batch: string,
  today = new Date().toISOString().slice(0, 10),
) {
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
    const rows = db
      .prepare(
        `SELECT entity,row_id rowId,field,before,after,a.rowid AS logId,
 EXISTS(SELECT 1 FROM audit_log b WHERE b.entity=a.entity AND b.row_id=a.row_id AND b.field=a.field AND b.rowid>a.rowid AND b.batch_id<>a.batch_id) later
 FROM audit_log a WHERE batch_id=? ORDER BY a.rowid DESC`,
      )
      .all(batch) as (Change & {
      before: string;
      after: string;
      later: number;
      logId: number;
    })[];
    const laterOn = db.prepare(
      `SELECT 1 FROM audit_log WHERE entity=? AND row_id=? AND field=? AND rowid>? AND batch_id<>?`,
    );
    const editedSince = db.prepare(
      `SELECT 1 FROM audit_log WHERE entity=? AND row_id=? AND rowid>? AND batch_id<>?`,
    );
    const created = new Set(
      rows.filter((r) => r.field === "$created").map((r) => r.entity + r.rowId),
    );
    const skipped: Skip[] = [];
    const changes: Mutation[] = [];
    const removingLinks = new Set<string>();
    const removedBills = new Set<string>();
    const seen = new Map<string, Mutation | null>();
    for (const row of rows) {
      const { entity, rowId, field } = row;
      if (created.has(entity + rowId) && field !== "$created") continue;
      const key = JSON.stringify([entity, rowId, field]);
      if (seen.has(key)) {
        const prior = seen.get(key);
        if (prior && "value" in prior) prior.value = JSON.parse(row.before);
        if (prior && "parts" in prior) prior.parts = JSON.parse(row.before);
        continue;
      }
      seen.set(key, null);
      function skip(reason: string) {
        skipped.push({ entity, rowId, field, reason });
      }
      const mate = pairOf(entity, field);
      const mateLater = mate
        ? laterOn.get(entity, rowId, mate, row.logId, batch)
        : undefined;
      if (row.later || mateLater) {
        skip("later edit");
        continue;
      }
      let change: Mutation;
      if (field === "$created") {
        if (!creatable.has(entity)) throw Error("Unknown creation");
        const seq = db
          .prepare(`SELECT sync_seq FROM "${entity}" WHERE id=?`)
          .pluck()
          .get(rowId);
        // Detection keeps writing to bills; only a later edit is in the way.
        const derived = entity.startsWith("recurring");
        const changed = derived
          ? seq === undefined ||
            editedSince.get(entity, rowId, row.logId, batch)
          : seq !== JSON.parse(row.after);
        if (changed) {
          skip(seq === undefined ? "missing row" : "changed since creation");
          continue;
        }
        if (entity === "transaction_tags") removingLinks.add(rowId);
        if (
          entity === "tags" &&
          db
            .prepare(
              "SELECT id FROM transaction_tags WHERE tag_id=? AND deleted_at IS NULL",
            )
            .pluck()
            .all(rowId)
            .some((id) => !removingLinks.has(String(id)))
        ) {
          skip("tag still in use");
          continue;
        }
        change = {
          entity,
          rowId,
          field: "deleted_at",
          value: new Date().toISOString(),
        };
        // No decision tells a taken-back bill from one the user stopped.
        if (entity === "recurrings") {
          removedBills.add(rowId);
          changes.push({ entity, rowId, field: "decision", value: null });
        }
      } else if (field === "$splits") {
        const amount = db
          .prepare("SELECT amount_cents FROM transactions WHERE id=?")
          .pluck()
          .get(rowId);
        const parts = JSON.parse(row.before) as Split[];
        if (amount === undefined) {
          skip("missing row");
          continue;
        }
        if (
          JSON.stringify(splitState(db, rowId)) !== row.after ||
          (parts.length &&
            parts.reduce((n, p) => n + p.amountCents, 0) !== amount)
        ) {
          skip("splits or parent changed");
          continue;
        }
        change = { entity: "transactions", rowId, parts };
      } else {
        const current = read(db, row);
        if (JSON.stringify(current) !== row.after) {
          skip(current === undefined ? "missing row" : "current value changed");
          continue;
        }
        change = { entity, rowId, field, value: JSON.parse(row.before) };
      }
      seen.set(key, change);
      changes.push(change);
      if (mate && "value" in change) {
        const mateKey = JSON.stringify([entity, rowId, mate]);
        if (!seen.has(mateKey)) {
          const mateRow = rows.find(
            (item) =>
              item.entity === entity &&
              item.rowId === rowId &&
              item.field === mate,
          );
          if (mateRow) {
            const mateChange = {
              entity,
              rowId,
              field: mate,
              value: JSON.parse(mateRow.before),
            };
            seen.set(mateKey, mateChange);
            changes.push(mateChange);
          }
        }
      }
    }
    for (const change of changes)
      if ("value" in change && change.field === "matched_transaction_id")
        if (typeof change.value === "string") releaseMatch(db, change.value);
    const undone = apply(db, who, changes, skipped);
    afterUndo(db, changes, removedBills, today);
    return { batch: undone, skipped };
  });
}
