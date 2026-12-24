import { randomUUIDv7 } from "node:crypto";
import { getTableColumns, getTableName } from "drizzle-orm";
import * as schema from "./schema.ts";
import { type Db, write } from "./database.ts";
import { retype } from "./typing.ts";
import { afterUndo, releaseMatch } from "./recurring.ts";
import { rematchAfterUndo } from "./scheduled.ts";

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
  "transactions.has_splits",
  "transactions.bank_note",
  "transfer_pairs.derived",
]);
// A large batch runs the same few statements many thousands of times. Preparing
// each one afresh holds gigabytes until the loop ends.
const statements = new WeakMap<Db, Map<string, ReturnType<Db["prepare"]>>>();
function cached(db: Db, sql: string) {
  let known = statements.get(db);
  if (!known) statements.set(db, (known = new Map()));
  let statement = known.get(sql);
  if (!statement) known.set(sql, (statement = db.prepare(sql)));
  return statement;
}
/**
 * Keeps the bank's merchant name. Call it before writing another name or source
 * over a row the bank still names.
 */
export function keepBankMerchant(db: Db, id: string) {
  cached(
    db,
    "UPDATE transactions SET bank_merchant=merchant WHERE id=? AND merchant_source='provider'",
  ).run(id);
}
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
  const value = cached(db, `SELECT "${field}" FROM "${entity}" WHERE id=?`)
    .pluck()
    .get(rowId);

  return value;
}
import { replaceSplits, sameSplits, splitState } from "./split-store.ts";
import type { Split } from "@budget-buddy/domain";
export type Creation = {
  entity: string;
  rowId: string;
  create: Record<string, Change["value"]>;
};
type Parts = { entity: "transactions"; rowId: string; parts: Split[] };
export type Mutation = Change | Creation | Parts;
// A stored value and who set it are one fact. Undo keeps or reverts both.
const paired: Record<string, Record<string, string>> = {
  transactions: {
    category_id: "category_source",
    category_source: "category_id",
    merchant: "merchant_source",
    merchant_source: "merchant",
    notes: "notes_source",
    notes_source: "notes",
    excluded: "excluded_source",
    excluded_source: "excluded",
    reviewed: "reviewed_source",
    reviewed_source: "reviewed",
  },
  transaction_tags: { deleted_at: "tag_source", tag_source: "deleted_at" },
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
  "saved_views",
  "dashboards",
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
  "scheduled_charges",
  "ai_suggestions",
]);
/** Columns that say who set a transaction's value, filled in by `edit`. */
const SOURCED = new Map([
  ["notes", "notes_source"],
  ["excluded", "excluded_source"],
  ["reviewed", "reviewed_source"],
]);
const SOURCE_OF = new Map(
  [...SOURCED]
    .map(([value, source]) => [source, value] as const)
    .concat([["tag_source", "deleted_at"]]),
);
/**
 * Adds, to each change, who made it, so that rules can tell a choice from a
 * value nobody picked. Clearing a note is withdrawing the choice. A caller that
 * names the source itself is left alone.
 */
function withSources(who: Actor, changes: Mutation[]): Mutation[] {
  if (who.actor === "sync") return changes;
  const named = new Set(
    changes.flatMap((c) => ("field" in c ? [c.rowId + c.field] : [])),
  );
  return changes.flatMap((change): Mutation[] => {
    if ("create" in change)
      return change.entity === "transaction_tags" && who.actor !== "user"
        ? [
            {
              ...change,
              create: { tag_source: who.actor, ...change.create },
            },
          ]
        : [change];
    if (!("field" in change)) return [change];
    const { entity, rowId, field, value } = change;
    let source: string | undefined;
    let by: string = who.actor;
    if (entity === "transactions") {
      source = SOURCED.get(field);
      if (field === "notes" && value === null) by = "none";
    } else if (entity === "transaction_tags" && field === "deleted_at") {
      // A tag a person took off stays off.
      if (value !== null && who.actor !== "rule") {
        source = "tag_source";
        by = "removed";
      }
    }
    if (!source || named.has(rowId + source)) return [change];
    return [change, { entity, rowId, field: source, value: by }];
  });
}
/**
 * Choosing a category, splitting or marking reviewed answers an agent's
 * suggestion. The answer joins the batch, so that Undo takes back both.
 */
function withAnswers(db: Db, who: Actor, changes: Mutation[]): Mutation[] {
  if (who.actor !== "user" && who.actor !== "agent") return changes;
  const answered = new Set<string>();
  const chosen = new Map<string, Change["value"]>();
  for (const change of changes) {
    if (change.entity !== "transactions" || "create" in change) continue;
    const { rowId } = change;
    if ("parts" in change) answered.add(rowId);
    else if (change.field === "category_id") chosen.set(rowId, change.value);
    // Merging categories moves rows without saying who chose.
    else if (change.field === "category_source") answered.add(rowId);
    else if (change.field === "reviewed" && change.value) answered.add(rowId);
  }
  if (!answered.size) return changes;
  const open = cached(
    db,
    `SELECT id, transaction_id transactionId, category_id categoryId
 FROM ai_suggestions WHERE deleted_at IS NULL AND decision='suggested'
 AND transaction_id IN (SELECT value FROM json_each(?))`,
  ).all(JSON.stringify([...answered])) as {
    id: string;
    transactionId: string;
    categoryId: string;
  }[];
  return changes.concat(
    open.map(({ id, transactionId, categoryId }) => ({
      entity: "ai_suggestions",
      rowId: id,
      field: "decision",
      value:
        chosen.get(transactionId) === categoryId ? "confirmed" : "dismissed",
    })),
  );
}
/**
 * Each `then` runs after the changes before it and adds more to the same batch, so
 * that one undo takes back all. What it returns says for itself who set each value.
 */
export function edit(
  db: Db,
  who: Actor,
  changes: Mutation[],
  ...then: (() => Mutation[])[]
) {
  const all = withAnswers(db, who, withSources(who, changes));
  return apply(db, who, all, undefined, then);
}
export type Skip = {
  entity: string;
  rowId: string;
  field: string;
  reason: string;
};
function apply(
  db: Db,
  who: Actor,
  changes: Mutation[],
  skipped?: Skip[],
  then: (() => Mutation[])[] = [],
  undoes?: string,
) {
  return write(db, () => {
    const batch = randomUUIDv7();
    db.prepare(
      "INSERT INTO audit_batches(id,actor,actor_id,created_at,undoes) VALUES(?,?,?,?,?)",
    ).run(
      batch,
      who.actor,
      who.actorId ?? null,
      new Date().toISOString(),
      undoes ?? null,
    );
    const log = db.prepare(
      "INSERT INTO audit_log(batch_id,actor,entity,row_id,field,before,after) VALUES(?,?,?,?,?,?,?)",
    );
    const creations: Creation[] = [];
    const bankNameKept = new Set<string>();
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
        cached(
          db,
          `INSERT INTO "${entity}" (${names.map((n) => '"' + n + '"')}) VALUES(${names.map(() => "?")})`,
        ).run([rowId, ...Object.values(change.create)]);
        const row = cached(db, `SELECT * FROM "${entity}" WHERE id=?`).get(
          rowId,
        ) as Record<string, unknown>;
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
        if (
          entity === "transactions" &&
          ["merchant", "merchant_source"].includes(change.field) &&
          !bankNameKept.has(rowId)
        ) {
          keepBankMerchant(db, rowId);
          bankNameKept.add(rowId);
        }
        cached(db, `UPDATE "${entity}" SET "${change.field}"=? WHERE id=?`).run(
          [change.value, rowId],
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
    for (let i = 0; i < changes.length; i++) {
      const change = changes[i]!;
      if (!skipped) {
        applyOne(change);
        continue;
      }
      // A value and who set it are next to each other, and go or stay together.
      const together = [change];
      const next = changes[i + 1];
      if (
        next &&
        "field" in change &&
        "field" in next &&
        next.entity === change.entity &&
        next.rowId === change.rowId &&
        pairOf(change.entity, change.field) === next.field
      ) {
        together.push(next);
        i++;
      }
      // Undo gets a savepoint per such group or complete split set. Only conflicts
      // with existing data may be skipped. Storage failures abort the batch.
      try {
        write(db, () => together.forEach(applyOne));
      } catch (error) {
        if (!(
          error instanceof Error &&
          "code" in error &&
          String(error.code).startsWith("SQLITE_CONSTRAINT_")
        ))
          throw error;
        for (const { entity, rowId, ...rest } of together)
          skipped.push({
            entity,
            rowId,
            field: "field" in rest ? rest.field : "$splits",
            reason: "conflict with current data",
          });
      }
    }
    for (const step of then) for (const change of step()) applyOne(change);
    // Capture each creation after all edits in this batch, in creation order.
    for (const { entity, rowId } of creations) {
      const seq = cached(db, `SELECT sync_seq FROM "${entity}" WHERE id=?`)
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
/** A link somebody made comes back even if its sides found partners meanwhile. */
function releasePairs(db: Db, id: string) {
  cached(
    db,
    `UPDATE transfer_pairs AS d SET deleted_at=datetime('now')
 WHERE d.deleted_at IS NULL AND d.derived=1 AND EXISTS(
  SELECT 1 FROM transfer_pairs p WHERE p.id=? AND p.derived=0
  AND (d.out_id IN (p.out_id,p.in_id) OR d.in_id IN (p.out_id,p.in_id)))`,
  ).run(id);
}
/**
 * Changes after `batch` that no longer stand between it and today: those taken
 * back, and the undos that took them back. Taking back an undo makes the change
 * count again.
 */
function cancelled(db: Db, batch: string): string {
  const undos = db
    .prepare(
      `SELECT u.id, u.undoes, b.rowid > (SELECT rowid FROM audit_batches WHERE id=?) later
 FROM audit_batches u JOIN audit_batches b ON b.id=u.undoes
 WHERE u.undoes IS NOT NULL`,
    )
    .all(batch) as { id: string; undoes: string; later: number }[];
  const undosOf = Map.groupBy(undos, (u) => u.undoes);
  const stands = (id: string): boolean =>
    !undosOf.get(id)?.some((u) => stands(u.id));
  return JSON.stringify(
    undos.flatMap((u) => [
      ...(u.later || !stands(u.id) ? [u.id] : []),
      ...(stands(u.undoes) ? [] : [u.undoes]),
    ]),
  );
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
    const gone = cancelled(db, batch);
    const rows = db
      .prepare(
        `SELECT entity,row_id rowId,field,before,after,a.rowid AS logId,
 EXISTS(SELECT 1 FROM audit_log b WHERE b.entity=a.entity AND b.row_id=a.row_id AND b.field=a.field AND b.rowid>a.rowid AND b.batch_id<>a.batch_id
  AND b.batch_id NOT IN (SELECT value FROM json_each(?))) later
 FROM audit_log a WHERE batch_id=? ORDER BY a.rowid DESC`,
      )
      .all(gone, batch) as (Change & {
      before: string;
      after: string;
      later: number;
      logId: number;
    })[];
    const since = `rowid>? AND batch_id<>? AND batch_id NOT IN (SELECT value FROM json_each(?))`;
    const laterOn = db.prepare(
      `SELECT 1 FROM audit_log WHERE entity=? AND row_id=? AND field=? AND ${since}`,
    );
    const editedSince = db.prepare(
      `SELECT 1 FROM audit_log WHERE entity=? AND row_id=? AND ${since}`,
    );
    /** Edited after it was made, and every edit taken back. */
    const asMade = (entity: string, rowId: string, logId: number) =>
      gone !== "[]" &&
      !editedSince.get(entity, rowId, logId, batch, gone) &&
      rows.every(
        (r) =>
          r.entity !== entity ||
          r.rowId !== rowId ||
          r.field === "$created" ||
          JSON.stringify(read(db, r)) === r.after,
      );
    const created = new Set(
      rows.filter((r) => r.field === "$created").map((r) => r.entity + r.rowId),
    );
    const skipped: Skip[] = [];
    const changes: Mutation[] = [];
    const newest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      const key = JSON.stringify([row.entity, row.rowId, row.field]);
      if (!newest.has(key)) newest.set(key, row);
    }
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
        ? laterOn.get(entity, rowId, mate, row.logId, batch, gone)
        : undefined;
      if (row.later || mateLater) {
        skip("later edit");
        continue;
      }
      let change: Mutation;
      if (field === "$created") {
        if (!creatable.has(entity)) throw Error("Unknown creation");
        const seq = cached(db, `SELECT sync_seq FROM "${entity}" WHERE id=?`)
          .pluck()
          .get(rowId);
        // Detection keeps writing to bills; only a later edit is in the way.
        const derived = entity.startsWith("recurring");
        const changed = derived
          ? seq === undefined ||
            editedSince.get(entity, rowId, row.logId, batch, gone)
          : seq !== JSON.parse(row.after) &&
            !carriedTag(db, entity, rowId, batch, row.logId, rows) &&
            !asMade(entity, rowId, row.logId);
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
          !sameSplits(JSON.stringify(splitState(db, rowId)), row.after) ||
          (parts.length &&
            parts.reduce((n, p) => n + p.amountCents, 0) !== amount)
        ) {
          skip("splits or parent changed");
          continue;
        }
        change = { entity: "transactions", rowId, parts };
      } else {
        const current = read(db, row);
        // A value and who set it go back together or not at all.
        const other = mate
          ? newest.get(JSON.stringify([entity, rowId, mate]))
          : undefined;
        if (
          JSON.stringify(current) !== row.after ||
          (other && JSON.stringify(read(db, other)) !== other.after)
        ) {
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
          const mateRow = newest.get(mateKey);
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
    keepUsed(db, changes, removedBills, skipped);
    for (const change of changes)
      if ("value" in change && change.field === "matched_transaction_id")
        if (typeof change.value === "string") releaseMatch(db, change.value);
    for (const change of changes)
      if (
        change.entity === "transfer_pairs" &&
        "value" in change &&
        change.field === "deleted_at" &&
        change.value === null
      )
        releasePairs(db, change.rowId);
    const inverse = apply(db, who, changes, skipped, undefined, batch);
    const scheduled = new Set(
      changes.flatMap((c) =>
        c.entity === "scheduled_charges" ? [c.rowId] : [],
      ),
    );
    if (scheduled.size) {
      rematchAfterUndo(db, scheduled);
      retype(db);
    }
    afterUndo(db, changes, removedBills, today);
    // Who set a value is not news when the value itself is already listed.
    const listed = new Set(skipped.map((s) => s.entity + s.rowId + s.field));
    return {
      batch: inverse,
      skipped: skipped.filter((s) => {
        const value = SOURCE_OF.get(s.field);
        return !value || !listed.has(s.entity + s.rowId + value);
      }),
    };
  });
}

/** Where a category, a group or a view can be in use: table and column. */
const USES: [entity: string, uses: [table: string, column: string][]][] = [
  [
    "categories",
    [
      ["transactions", "category_id"],
      ["transaction_splits", "category_id"],
      ["budget_baselines", "category_id"],
      ["budget_overrides", "category_id"],
      ["recurrings", "category_id"],
      ["recurring_occurrences", "category_id"],
      ["scheduled_charges", "category_id"],
      ["ai_suggestions", "category_id"],
      ["rules", "conditions"],
      ["rules", "actions"],
      ["saved_views", "filters"],
    ],
  ],
  // After the categories: one that stays keeps its group.
  [
    "category_groups",
    [
      ["categories", "group_id"],
      ["rules", "conditions"],
      ["saved_views", "filters"],
    ],
  ],
  ["saved_views", [["dashboard_widgets", "config"]]],
];
/**
 * Takes out of `changes` the removal of anything still used by a row that this
 * undo neither removes nor puts back.
 */
function keepUsed(
  db: Db,
  changes: Mutation[],
  removedBills: ReadonlySet<string>,
  skipped: Skip[],
) {
  const removes = (c: Mutation) =>
    "value" in c && c.field === "deleted_at" && c.value !== null;
  const going = changes.filter(
    (c) => removes(c) && USES.some(([entity]) => entity === c.entity),
  );
  if (!going.length) return;
  const key = (table: string, rowId: string, column: string) =>
    `${table} ${rowId} ${column}`;
  const handled = new Set(
    changes.map((c) =>
      key(c.entity, c.rowId, "field" in c ? c.field : "$splits"),
    ),
  );
  for (const [entity, uses] of USES)
    for (const change of going) {
      if (change.entity !== entity) continue;
      const { rowId } = change;
      const used = uses.some(([table, column]) => {
        const json = !column.endsWith("_id");
        const parent =
          table === "transaction_splits"
            ? "transaction_id"
            : table === "recurring_occurrences"
              ? "recurring_id"
              : "NULL";
        const rows = db
          .prepare(
            `SELECT id, ${parent} parent FROM "${table}" WHERE deleted_at IS NULL
 AND ${json ? `instr("${column}",?)>0` : `"${column}"=?`}`,
          )
          .all(rowId) as { id: string; parent: string | null }[];
        return rows.some(
          ({ id, parent }) =>
            !handled.has(key(table, id, "deleted_at")) &&
            !handled.has(key(table, id, column)) &&
            !(
              parent &&
              (handled.has(key("transactions", parent, "$splits")) ||
                removedBills.has(parent))
            ),
        );
      });
      if (!used) continue;
      changes.splice(changes.indexOf(change), 1);
      handled.delete(key(entity, rowId, "deleted_at"));
      skipped.push({
        entity,
        rowId,
        field: "$created",
        reason: "still in use",
      });
    }
}

/**
 * A tag link added to a pending row is moved onto its posted row by sync,
 * which bumps `sync_seq`. Allow undoing it while nothing else changed the link.
 */
function carriedTag(
  db: Db,
  entity: string,
  rowId: string,
  batch: string,
  logId: number,
  rows: readonly {
    entity: string;
    rowId: string;
    field: string;
    after: string;
  }[],
) {
  if (entity !== "transaction_tags") return false;
  const later = db
    .prepare(
      `SELECT 1 FROM audit_log WHERE entity='transaction_tags' AND row_id=? AND rowid>? AND batch_id<>? LIMIT 1`,
    )
    .get(rowId, logId, batch);
  if (later) return false;
  const field = (name: string) =>
    rows.find(
      (r) => r.entity === entity && r.rowId === rowId && r.field === name,
    );
  const txRow = field("transaction_id");
  const tagRow = field("tag_id");
  if (!txRow || !tagRow) return false;
  const live = db
    .prepare(
      `SELECT tt.tag_id AS tagId, tt.deleted_at AS deletedAt, t.pending_transaction_id AS pendingId
 FROM transaction_tags tt JOIN transactions t ON t.id=tt.transaction_id
 WHERE tt.id=?`,
    )
    .get(rowId) as
    | { tagId: string; deletedAt: string | null; pendingId: string | null }
    | undefined;
  return (
    !!live &&
    live.deletedAt === null &&
    live.tagId === JSON.parse(tagRow.after) &&
    live.pendingId === JSON.parse(txRow.after)
  );
}
