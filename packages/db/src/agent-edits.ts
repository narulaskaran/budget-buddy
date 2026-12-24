// What an agent with the `write` scope can change on transactions. Its work is
// logged under its name, and it never writes over what a person decided: not
// what they chose, what they looked at and kept, or what they took back.
import { randomUUIDv7 } from "node:crypto";
import { edit, type Actor, type Mutation } from "./audit.ts";
import { write, type Db } from "./database.ts";
import { VISIBLE } from "./filters.ts";
import { OTHER_TYPE } from "./suggestions.ts";
import { categoryTypes, fits } from "./category-types.ts";
import { refit, TransactionError } from "./transactions.ts";

/** In one call. */
export const MOST_ROWS = 500;

type Edit = "category" | "note" | "tag" | "reviewed";
export type AgentChange = {
  ids: readonly string[];
  categoryId?: string;
  note?: string;
  addTags?: readonly string[];
  removeTags?: readonly string[];
  reviewed?: true;
};
export type AgentChanges = {
  batch: string | null;
  /** Transactions changed. */
  count: number;
  /** How many of each. */
  changed: Partial<Record<Edit, number>>;
  /** Already as asked, so nothing was written. */
  same: number;
  skipped: { id: string; what: Edit; why: string }[];
};

type Row = {
  id: string;
  categoryId: string | null;
  categorySource: string;
  notes: string | null;
  notesSource: string;
  reviewed: number;
  reviewedSource: string;
  type: string | null;
  typeReason: string | null;
  split: number;
};

/** A person reviewed it and kept it, rather than a rule or an agent. */
const looked = (row: { reviewed: number; reviewedSource: string }) =>
  row.reviewed === 1 && ["user", "none"].includes(row.reviewedSource);

const actorOf = (agentId: string): Actor => ({
  actor: "agent",
  actorId: agentId,
});

type Last = { actor: string; before: string; after: string };
/** The latest logged change of a field on each of these rows. */
function lastChange(
  db: Db,
  entity: string,
  field: string,
  ids: readonly string[],
) {
  const rows = db
    .prepare(
      `SELECT row_id id, actor, before, after FROM audit_log
 WHERE entity=? AND field=? AND before IS NOT after
 AND row_id IN (SELECT value FROM json_each(?)) ORDER BY rowid`,
    )
    .all(entity, field, JSON.stringify(ids)) as (Last & { id: string })[];
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Whether a person has settled a value, so that `wanted` may not replace it.
 * Taking an agent's choice back counts, although nothing is left of it on the
 * row: only the log remembers. Applying their own rules does not count.
 */
function settled(
  db: Db,
  ids: readonly string[],
  field: string,
  sourceField: string,
) {
  const values = lastChange(db, "transactions", field, ids);
  const sources = lastChange(db, "transactions", sourceField, ids);
  return (id: string, source: string, wanted: string | number) => {
    if (source === "user") return true;
    if (sources.get(id)?.actor === "user" && source !== "rule") return true;
    const last = values.get(id);
    return last?.actor === "user" && last.before === JSON.stringify(wanted);
  };
}

/** Everything an agent can set on transactions, as one batch. */
export function changeTransactions(
  db: Db,
  agentId: string,
  asked: readonly AgentChange[],
  /** Tags to make first, if anything ends up using them. */
  newTags: readonly { id: string; name: string }[] = [],
): AgentChanges {
  return write(db, () => {
    const ids = [...new Set(asked.flatMap((change) => change.ids))];
    if (ids.length > MOST_ROWS)
      throw new TransactionError(
        400,
        `Change ${MOST_ROWS} transactions at most in one call.`,
      );
    const rows = new Map(
      (
        db
          .prepare(
            `SELECT t.id, t.category_id categoryId, t.category_source categorySource,
 t.notes, t.notes_source notesSource, t.reviewed, t.reviewed_source reviewedSource,
 t.type, t.type_reason typeReason, EXISTS(SELECT 1 FROM transaction_splits x
  WHERE x.transaction_id=t.id AND x.deleted_at IS NULL) split
 FROM transactions t WHERE ${VISIBLE}
 AND t.id IN (SELECT value FROM json_each(?))`,
          )
          .all(JSON.stringify(ids)) as Row[]
      ).map((row) => [row.id, row]),
    );
    const found = [...rows.keys()];
    const types = categoryTypes(db);
    const categorySettled = settled(
      db,
      found,
      "category_id",
      "category_source",
    );
    const noteSettled = settled(db, found, "notes", "notes_source");
    const reviewSettled = settled(db, found, "reviewed", "reviewed_source");
    const tags = tagLinks(db, found);

    const changes: Mutation[] = [];
    const touched = new Set<string>();
    const changed: AgentChanges["changed"] = {};
    const skipped: AgentChanges["skipped"] = [];
    const usedTags = new Set<string>();
    const done = new Set<string>();
    let same = 0;

    for (const { ids: listed, ...change } of asked)
      for (const id of new Set(listed)) {
        const row = rows.get(id);
        const skip = (what: Edit, why: string) =>
          skipped.push({ id, what, why });
        const set = (field: string, value: string | number) =>
          changes.push({ entity: "transactions", rowId: id, field, value });
        const did = (what: Edit) => {
          changed[what] = (changed[what] ?? 0) + 1;
          touched.add(id);
        };
        /** The first of two answers for one thing is the one that counts. */
        const first = (what: Edit, key: string = what) => {
          if (done.has(id + key)) {
            skip(what, "listed twice; the first was used");
            return false;
          }
          done.add(id + key);
          return true;
        };

        if (change.categoryId !== undefined && first("category")) {
          const want = change.categoryId;
          if (!row) skip("category", "no such transaction");
          else if (row.split) skip("category", "split across categories");
          else if (row.type === "transfer")
            skip("category", "a transfer has no category");
          else if (!fits(types, want, row.type)) skip("category", OTHER_TYPE);
          else if (row.categoryId === want) same++;
          else if (categorySettled(id, row.categorySource, want))
            skip("category", "the user chose its category");
          else if (looked(row)) skip("category", "already reviewed as it is");
          else {
            set("category_id", want);
            set("category_source", "agent");
            did("category");
          }
        }
        if (change.note !== undefined && first("note")) {
          const want = change.note;
          if (!row) skip("note", "no such transaction");
          else if (row.notes === want) same++;
          else if (
            noteSettled(id, row.notesSource, want) ||
            (row.notes !== null && row.notesSource === "none")
          )
            skip(
              "note",
              row.notes === null
                ? "the user removed its note"
                : "the user wrote its note",
            );
          else {
            set("notes", want);
            did("note");
          }
        }
        if (change.reviewed && first("reviewed")) {
          if (!row) skip("reviewed", "no such transaction");
          else if (row.reviewed) same++;
          else if (row.typeReason === "unpaired-transfer")
            skip(
              "reviewed",
              "only the user can say if this went to their own account; link_transfer works if you find the other side",
            );
          else if (reviewSettled(id, row.reviewedSource, 1))
            skip("reviewed", "the user put it back to review");
          else {
            set("reviewed", 1);
            did("reviewed");
          }
        }
        for (const tagId of change.addTags ?? []) {
          if (!first("tag", "tag" + tagId)) continue;
          const link = tags(id, tagId);
          if (!row) skip("tag", "no such transaction");
          else if (link?.live) same++;
          else if (link?.takenOff) skip("tag", "the user took that tag off");
          else {
            changes.push({
              entity: "transaction_tags",
              rowId: randomUUIDv7(),
              create: { transaction_id: id, tag_id: tagId },
            });
            usedTags.add(tagId);
            did("tag");
          }
        }
        for (const tagId of change.removeTags ?? []) {
          if (!first("tag", "tag" + tagId)) continue;
          const link = tags(id, tagId);
          if (!row) skip("tag", "no such transaction");
          else if (!link?.live) same++;
          else if (link.byUser) skip("tag", "the user added that tag");
          else {
            changes.push({
              entity: "transaction_tags",
              rowId: link.live,
              field: "deleted_at",
              value: new Date().toISOString(),
            });
            did("tag");
          }
        }
      }

    const batch = changes.length
      ? edit(db, actorOf(agentId), [
          ...newTags
            .filter((tag) => usedTags.has(tag.id))
            .map(({ id, name }) => ({
              entity: "tags",
              rowId: id,
              create: { name },
            })),
          ...changes,
        ])
      : null;
    return { batch, count: touched.size, changed, same, skipped };
  });
}

function tagLinks(db: Db, ids: readonly string[]) {
  const links = db
    .prepare(
      `SELECT id, transaction_id transactionId, tag_id tagId, tag_source source,
 deleted_at IS NULL live FROM transaction_tags
 WHERE transaction_id IN (SELECT value FROM json_each(?)) ORDER BY id`,
    )
    .all(JSON.stringify(ids)) as {
    id: string;
    transactionId: string;
    tagId: string;
    source: string;
    live: number;
  }[];
  const last = lastChange(
    db,
    "transaction_tags",
    "deleted_at",
    links.map((link) => link.id),
  );
  const byPair = new Map<
    string,
    { live?: string; byUser: boolean; takenOff: boolean }
  >();
  for (const link of links) {
    const key = link.transactionId + link.tagId;
    const state = byPair.get(key) ?? { byUser: false, takenOff: false };
    const by = last.get(link.id)?.actor;
    if (link.live) {
      state.live = link.id;
      // Put back by the user counts as added by the user.
      state.byUser = link.source === "user" || by === "user";
    }
    // Without a log it came along from the pending row, where a person did it.
    else state.takenOff = by ? by === "user" : link.source === "removed";
    byPair.set(key, state);
  }
  return (id: string, tagId: string) => byPair.get(id + tagId);
}

// Transfers.

type Side = {
  id: string;
  amountCents: number;
  accountId: string;
  currency: string;
  kind: string;
  categorySource: string;
  userType: string | null;
  ruleType: string | null;
  type: string | null;
  typeReason: string | null;
  reviewed: number;
  reviewedSource: string;
  split: number;
};
const refuse = (message: string): never => {
  throw new TransactionError(409, message);
};

function side(db: Db, id: string): Side {
  const row = db
    .prepare(
      `SELECT t.id, t.amount_cents amountCents, t.account_id accountId,
 a.currency, a.kind, t.category_source categorySource, t.user_type userType,
 t.rule_type ruleType, t.type, t.type_reason typeReason, t.reviewed,
 t.reviewed_source reviewedSource, EXISTS(SELECT 1 FROM transaction_splits x
  WHERE x.transaction_id=t.id AND x.deleted_at IS NULL) split
 FROM transactions t JOIN accounts a ON a.id=t.account_id
 WHERE t.id=? AND ${VISIBLE}`,
    )
    .get(id) as Side | undefined;
  return row ?? refuse(`There is no transaction ${id}.`);
}

type Pair = { id: string; outId: string; inId: string; derived: number };
const pairOf = (db: Db, id: string) =>
  db
    .prepare(
      `SELECT id, out_id outId, in_id inId, derived FROM transfer_pairs
 WHERE deleted_at IS NULL AND (out_id=@id OR in_id=@id)`,
    )
    .get({ id }) as Pair | undefined;

const lastByUser = (db: Db, entity: string, id: string, field: string) =>
  lastChange(db, entity, field, [id]).get(id)?.actor === "user";

/** Joins money that left one of the user's accounts to where it arrived. */
export function linkTransfer(
  db: Db,
  agentId: string,
  outId: string,
  inId: string,
): { batch: string | null } {
  return write(db, () => {
    const out = side(db, outId);
    const into = side(db, inId);
    if (out.amountCents >= 0 || into.amountCents <= 0)
      refuse("Give the side where money left first, then where it arrived.");
    if (out.amountCents !== -into.amountCents)
      refuse("The two amounts differ, so these are not one transfer.");
    if (out.accountId === into.accountId)
      refuse("Both are in the same account.");
    if (out.currency !== into.currency)
      refuse("The two are in different currencies.");
    const existing = pairOf(db, outId);
    if (existing?.inId === inId) return { batch: null };
    if (existing || pairOf(db, inId))
      refuse(
        "One of them is already linked to another transaction. Unlink that first.",
      );
    if (into.kind === "loan")
      refuse(
        "A loan payment counts as spending on the account that paid it, so it is not linked.",
      );
    const changes: Mutation[] = [];
    for (const row of [out, into]) {
      const which = row === out ? "money out" : "money in";
      if (row.split) refuse(`The user split the ${which} across categories.`);
      if (row.categorySource === "user")
        refuse(`The user chose a category for the ${which}.`);
      if (row.userType !== "transfer") {
        const last = lastChange(db, "transactions", "user_type", [row.id]);
        const agents = last.get(row.id)?.actor === "agent";
        if (row.userType !== null ? !agents : last.has(row.id) && !agents)
          refuse(`The user decided what the ${which} is.`);
        // An agent took it apart before.
        if (row.userType !== null)
          changes.push({
            entity: "transactions",
            rowId: row.id,
            field: "user_type",
            value: null,
          });
      }
      if (looked(row) && row.type !== "transfer")
        refuse(`The user reviewed the ${which} as it is.`);
    }
    const before = db
      .prepare("SELECT id FROM transfer_pairs WHERE out_id=? AND in_id=?")
      .pluck()
      .all(outId, inId) as string[];
    if (before.some((id) => lastByUser(db, "transfer_pairs", id, "deleted_at")))
      refuse("The user took this link apart.");
    const batch = edit(db, actorOf(agentId), [
      ...changes,
      {
        entity: "transfer_pairs",
        rowId: randomUUIDv7(),
        create: { out_id: outId, in_id: inId },
      },
    ]);
    for (const { id } of [out, into]) {
      const { type, typeReason } = side(db, id);
      if (type !== "transfer")
        refuse(
          typeReason === "rule"
            ? "A rule says one of them is not a transfer."
            : "One of them pays a bill, so it counts as spending.",
        );
    }
    return { batch };
  });
}

/**
 * Takes a transfer apart. Two rows that found each other would do so again, so
 * at least one has to be something else.
 */
export function unlinkTransfer(
  db: Db,
  agentId: string,
  id: string,
  really: { out?: "regular"; in?: "regular" | "income" },
): { batch: string | null } {
  return write(db, () => {
    side(db, id);
    const pair = pairOf(db, id);
    if (!pair) return { batch: null };
    if (
      lastByUser(db, "transfer_pairs", pair.id, "deleted_at") ||
      (!pair.derived && !madeByAgent(db, pair.id))
    )
      refuse("The user linked these two.");
    const changes: Mutation[] = pair.derived
      ? []
      : [
          {
            entity: "transfer_pairs",
            rowId: pair.id,
            field: "deleted_at",
            value: new Date().toISOString(),
          },
        ];
    for (const [rowId, type] of [
      [pair.outId, really.out],
      [pair.inId, really.in],
    ] as const) {
      if (!type) continue;
      if (
        side(db, rowId).userType !== null ||
        lastByUser(db, "transactions", rowId, "user_type")
      )
        refuse("The user decided what one of them is.");
      changes.push({
        entity: "transactions",
        rowId,
        field: "user_type",
        value: type,
      });
      changes.push(...refit(db, rowId, type));
    }
    const batch = changes.length ? edit(db, actorOf(agentId), changes) : null;
    const now = pairOf(db, pair.outId);
    if (now?.inId === pair.inId)
      refuse(
        "These two match by themselves and would link again. Say what at least one of them really is.",
      );
    return { batch };
  });
}

const madeByAgent = (db: Db, id: string) =>
  db
    .prepare(
      "SELECT actor FROM audit_log WHERE entity='transfer_pairs' AND row_id=? AND field='$created'",
    )
    .pluck()
    .get(id) === "agent";
