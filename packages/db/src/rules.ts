// Rules: their storage, and what they write on transactions. The logic of
// matching lives in packages/domain. This file decides what may be overwritten.
//
// Every value a rule can set has layers: the bank's fact, the rules' result and
// the user's choice. A column says who set the stored value (`*_source`, and
// `user_type` beside `rule_type`). Rules write only where no person or agent has
// chosen, and take back what they wrote once no rule asks for it:
//
//   value       bank's fact, when no rule asks        user's choice clears by
//   category    provider category keys                categoryId: null
//   merchant    bank_merchant                         merchant: null
//   note        none                                  notes: null
//   excluded    off                                   excluded: null
//   reviewed    off                                   reviewed: null
//   type        rule_type empty, then typing decides  type: null
//   tags        not there                             a tag taken off stays off
//
// A value nobody is recorded as having set, but which is not the bank's fact,
// counts as a choice.
import {
  categoryTypes,
  fits,
  misfit,
  type CategoryTypes,
} from "./category-types.ts";
import { createHash, randomUUIDv7 } from "node:crypto";
import {
  TRANSFER_WINDOW_DAYS,
  baseTyping,
  compileRules,
  ruleError,
  type Account,
  type Rule,
  type RuleActions,
  type RuleConditions,
  type Transaction,
  type TransactionType,
} from "@budget-buddy/domain";
import { edit, keepBankMerchant, type Actor, type Mutation } from "./audit.ts";
import { afterCursor, decodeCursor, takePage } from "./cursor.ts";
import { write, type Db } from "./database.ts";
import { SHOWN, VISIBLE } from "./filters.ts";
import { VENMO_ACCOUNT } from "./payment-sql.ts";
import { scheduledTaken } from "./scheduled.ts";
import { loadProviderCategories, bankCategory } from "./starter.ts";
import { retype } from "./typing.ts";

// The server builds its request schema from these.
export { RULE_FIELDS, RULE_OPERATORS } from "@budget-buddy/domain";

export class RuleError extends Error {
  status: number;
  field?: string;
  constructor(status: number, message: string, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export type RuleDefinition = {
  name: string;
  conditions: RuleConditions;
  actions: RuleActions;
  stop?: boolean;
  enabled?: boolean;
};
export type StoredRule = {
  id: string;
  name: string;
  priority: number;
  conditions: RuleConditions;
  actions: RuleActions;
  stop: boolean;
  enabled: boolean;
  /** Why the app switched the rule off, if it did. */
  offReason: string | null;
};
/** A rule being edited, to preview before it is saved. */
export type RuleDraft = Omit<RuleDefinition, "name"> & {
  /** The saved rule this replaces. Without one it runs after all others. */
  id?: string;
  name?: string;
};

export type RuleValues = {
  merchant: string;
  categoryId: string | null;
  type: string | null;
  note: string | null;
  excluded: boolean;
  reviewed: boolean;
  tagIds: string[];
};
/** What a choice of the user's keeps a rule from setting. */
export type Held = Cleared | "tags" | "split";
export type RuleSample = {
  id: string;
  date: string;
  amountCents: number;
  description: string;
  before: RuleValues;
  after: RuleValues;
  /** Left alone, because the user has set these on the transaction. */
  held: Held[];
  /** Whether the previewed rule itself matches. True without a draft. */
  matched: boolean;
};
export type RulePreview = {
  count: number;
  protectedCount: number;
  /** Transactions the draft matches, changed or not. Null without a draft. */
  matchCount: number | null;
  /** How many of those would change; the rest of `count` is older rules'. */
  matchChanged: number | null;
  /** Matches where something the user set is left alone. */
  matchHeld: number | null;
  /** The draft's own matches first, and among those the ones that change. */
  sample: RuleSample[];
  /** Matches with something held back, so that it can be explained. */
  heldSample: RuleSample[];
  /** Send this back to apply exactly what was previewed. */
  token: string;
};

export type Cleared =
  "category" | "merchant" | "notes" | "excluded" | "reviewed" | "type";

const SAMPLE = 20;
const HELD_SAMPLE = 5;
const MAX_NAME = 200;

// Stored rules.

type RuleRow = {
  id: string;
  name: string;
  priority: number;
  conditions: string;
  actions: string;
  stop: number;
  enabled: number;
  offReason: string | null;
};

const RULE_COLUMNS = `SELECT id, name, priority, conditions, actions, stop, enabled,
 off_reason AS offReason FROM rules WHERE deleted_at IS NULL`;

function liveIds(db: Db, table: "categories" | "tags" | "accounts" | "rules") {
  return new Set(
    db
      .prepare(`SELECT id FROM ${table} WHERE deleted_at IS NULL`)
      .pluck()
      .all() as string[],
  );
}
function references(db: Db) {
  return {
    categories: liveIds(db, "categories"),
    tags: liveIds(db, "tags"),
    accounts: liveIds(db, "accounts"),
  };
}
type References = ReturnType<typeof references>;

const conditionList = (conditions: RuleConditions) =>
  "any" in conditions ? conditions.any : conditions.all;

/** What a rule points at that is no longer there. */
function missing(
  refs: References,
  conditions: RuleConditions,
  actions: RuleActions,
): { field: string; message: string } | null {
  if (
    conditionList(conditions).some(
      (c) => c.field === "account" && !refs.accounts.has(String(c.value)),
    )
  )
    return { field: "conditions", message: "That account no longer exists." };
  if (actions.categoryId && !refs.categories.has(actions.categoryId))
    return {
      field: "actions.categoryId",
      message: "That category no longer exists.",
    };
  if (actions.tags?.some((id) => !refs.tags.has(id)))
    return { field: "actions.tags", message: "That tag no longer exists." };
  return null;
}

/** A rule that sets both must set a category of that type. */
const mismatched = (types: CategoryTypes, actions: RuleActions) =>
  actions.categoryId &&
  actions.type &&
  !fits(types, actions.categoryId, actions.type)
    ? {
        field: "actions.categoryId",
        message: misfit(types, actions.categoryId),
      }
    : null;

function parsed(row: RuleRow, refs: References) {
  let conditions = { all: [] } as RuleConditions;
  let actions = {} as RuleActions;
  let broken: string | null = null;
  try {
    conditions = JSON.parse(row.conditions) as RuleConditions;
    actions = JSON.parse(row.actions) as RuleActions;
    broken =
      ruleError(conditions, actions)?.message ??
      missing(refs, conditions, actions)?.message ??
      null;
  } catch {
    broken = "This rule cannot be read.";
  }
  const rule: StoredRule = {
    id: row.id,
    name: row.name,
    priority: row.priority,
    conditions,
    actions,
    stop: Boolean(row.stop),
    enabled: Boolean(row.enabled) && !broken,
    offReason: broken ?? row.offReason,
  };
  return { rule, broken, stored: row };
}

function loadRules(db: Db, refs = references(db)) {
  return (
    db.prepare(RULE_COLUMNS + " ORDER BY priority, id").all() as RuleRow[]
  ).map((row) => parsed(row, refs));
}
type Loaded = ReturnType<typeof loadRules>;

/** Stores the switching off of rules whose category, account or tag is gone. */
function switchOff(db: Db, rules: Loaded) {
  const update = db.prepare(
    "UPDATE rules SET enabled=0, off_reason=? WHERE id=?",
  );
  for (const { broken, stored, rule } of rules)
    if (broken && stored.enabled) update.run(broken, rule.id);
}

export function listRules(db: Db, page: { cursor?: string; limit: number }) {
  const cursor = decodeCursor(page.cursor, "number");
  const after = afterCursor(cursor, "priority");
  const refs = references(db);
  const rows = db
    .prepare(RULE_COLUMNS + after.sql + " ORDER BY priority, id LIMIT ?")
    .all(...after.params, page.limit + 1) as RuleRow[];
  return takePage(
    rows.map((row) => parsed(row, refs).rule),
    page.limit,
    (rule) => rule.priority,
  );
}

export function getRule(db: Db, id: string): StoredRule {
  const row = db.prepare(RULE_COLUMNS + " AND id=?").get(id) as
    RuleRow | undefined;
  if (!row) throw new RuleError(404, "That rule does not exist.");
  return parsed(row, references(db)).rule;
}

function checkName(name: string) {
  const trimmed = name.trim();
  if (!trimmed) throw new RuleError(400, "Enter a name.", "name");
  if (trimmed.length > MAX_NAME)
    throw new RuleError(400, "That name is too long.", "name");
  return trimmed;
}

export function checkDefinition(
  db: Db,
  conditions: RuleConditions,
  actions: RuleActions,
) {
  const problem =
    ruleError(conditions, actions) ??
    missing(references(db), conditions, actions) ??
    mismatched(categoryTypes(db), actions);
  if (problem) throw new RuleError(400, problem.message, problem.field);
}

export const nextPriority = (db: Db) =>
  Number(
    db
      .prepare(
        "SELECT coalesce(max(priority),0) FROM rules WHERE deleted_at IS NULL",
      )
      .pluck()
      .get(),
  ) + 1;

export function createRule(
  db: Db,
  input: RuleDefinition,
  actor: Actor = { actor: "user" },
  ...then: (() => Mutation[])[]
) {
  return write(db, () => {
    const name = checkName(input.name);
    checkDefinition(db, input.conditions, input.actions);
    const id = randomUUIDv7();
    const batch = edit(
      db,
      actor,
      [
        {
          entity: "rules",
          rowId: id,
          create: {
            name,
            priority: nextPriority(db),
            conditions: JSON.stringify(input.conditions),
            actions: JSON.stringify(input.actions),
            stop: Number(input.stop ?? false),
            enabled: Number(input.enabled ?? true),
            off_reason: null,
          },
        },
      ],
      ...then,
    );
    return { id, batch };
  });
}

/** A rule that does the same, and whether a person removed it. */
export function sameRule(
  db: Db,
  { conditions, actions, stop }: Omit<RuleDefinition, "name">,
) {
  const rows = db
    .prepare(
      `SELECT r.id, r.name, r.deleted_at IS NULL live, (
  SELECT a.actor FROM audit_log a WHERE a.entity='rules' AND a.row_id=r.id
  AND a.field='deleted_at' ORDER BY a.rowid DESC LIMIT 1) removedBy
 FROM rules r WHERE r.conditions=? AND r.actions=? AND r.stop=?
 ORDER BY live DESC, r.id DESC LIMIT 1`,
    )
    .get(
      JSON.stringify(conditions),
      JSON.stringify(actions),
      Number(stop ?? false),
    ) as
    | { id: string; name: string; live: number; removedBy: string | null }
    | undefined;
  return (
    rows && {
      id: rows.id,
      name: rows.name,
      live: rows.live === 1,
      removedByUser: rows.live === 0 && rows.removedBy === "user",
    }
  );
}

/**
 * Saves a rule and applies the saved rules to all history, as one batch.
 * `token` is from the preview of the same rule: it stops when what would be
 * written is no longer what was previewed.
 */
export function createRuleOverHistory(
  db: Db,
  input: RuleDefinition,
  token: string,
  actor: Actor = { actor: "user" },
) {
  return write(db, () => {
    let count = 0;
    const made = createRule(db, input, actor, () => {
      const plans = plan(db, active(loadRules(db)), null);
      if (tokenFor(plans) !== token) throw stale();
      const changed = plans.filter(changes);
      count = changed.length;
      return mutations(changed);
    });
    return { ...made, count };
  });
}

export function updateRule(
  db: Db,
  id: string,
  patch: Partial<RuleDefinition>,
  actor: Actor = { actor: "user" },
) {
  return write(db, () => {
    const current = getRule(db, id);
    const redefined = Boolean(patch.conditions || patch.actions);
    const conditions = patch.conditions ?? current.conditions;
    const actions = patch.actions ?? current.actions;
    if (redefined || patch.enabled) checkDefinition(db, conditions, actions);
    const values: Record<string, string | number | null | undefined> = {
      name: patch.name === undefined ? undefined : checkName(patch.name),
      conditions: patch.conditions && JSON.stringify(patch.conditions),
      actions: patch.actions && JSON.stringify(patch.actions),
      stop: patch.stop === undefined ? undefined : Number(patch.stop),
      enabled: patch.enabled === undefined ? undefined : Number(patch.enabled),
      // Saying on or off, or fixing the rule, answers why it was switched off.
      off_reason: redefined || patch.enabled !== undefined ? null : undefined,
    };
    const changes: Mutation[] = [];
    for (const [field, value] of Object.entries(values))
      if (value !== undefined)
        changes.push({ entity: "rules", rowId: id, field, value });
    return { id, batch: changes.length ? edit(db, actor, changes) : null };
  });
}

export function deleteRule(
  db: Db,
  id: string,
  actor: Actor = { actor: "user" },
) {
  return write(db, () => {
    getRule(db, id);
    const batch = edit(db, actor, [
      {
        entity: "rules",
        rowId: id,
        field: "deleted_at",
        value: new Date().toISOString(),
      },
    ]);
    return { id, batch };
  });
}

export function reorderRules(
  db: Db,
  ids: readonly string[],
  actor: Actor = { actor: "user" },
) {
  return write(db, () => {
    const live = liveIds(db, "rules");
    if (
      ids.length !== live.size ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !live.has(id))
    )
      throw new RuleError(400, "List every rule exactly once.", "ids");
    const batch = edit(
      db,
      actor,
      ids.map((id, i) => ({
        entity: "rules",
        rowId: id,
        field: "priority",
        value: i + 1,
      })),
    );
    return { batch };
  });
}
// What the rules would write.

export type RuleTxRow = {
  id: string;
  accountId: string;
  date: string;
  amountCents: number;
  description: string;
  merchant: string;
  merchantSource: string;
  bankMerchant: string | null;
  categoryId: string | null;
  categorySource: string;
  notes: string | null;
  /** What a payment was for, from the payment app. */
  bankNote: string | null;
  notesSource: string;
  excluded: number;
  excludedSource: string;
  reviewed: number;
  reviewedSource: string;
  userType: string | null;
  ruleType: string | null;
  /** What typing last decided: the type the user sees. */
  type: string | null;
  plaidPrimary: string | null;
  plaidDetailed: string | null;
  pending: number;
  split: number;
  /** It is a Venmo payment, and what that was for. */
  paid: number;
  paidFor: string | null;
};
type Row = RuleTxRow;

const ROW_COLUMNS = `SELECT t.id, t.account_id AS accountId, t.date,
 t.amount_cents AS amountCents, t.description, t.merchant,
 t.merchant_source AS merchantSource, t.bank_merchant AS bankMerchant,
 t.category_id AS categoryId, t.category_source AS categorySource, t.notes,
 t.bank_note AS bankNote,
 t.notes_source AS notesSource, t.excluded, t.excluded_source AS excludedSource,
 t.reviewed, t.reviewed_source AS reviewedSource, t.user_type AS userType,
 t.rule_type AS ruleType, t.type, t.plaid_primary AS plaidPrimary,
 t.plaid_detailed AS plaidDetailed, t.pending,
 EXISTS(SELECT 1 FROM transaction_splits s WHERE s.transaction_id=t.id
  AND s.deleted_at IS NULL) AS split,
 t.account_id='${VENMO_ACCOUNT}' AS paid,
 (SELECT p.found_category_id FROM venmo_payments p
  WHERE p.transaction_id=t.id) AS paidFor`;

/** By id, the listed rows are looked up one by one, never by scanning. */
export function loadRuleRows(db: Db, ids: readonly string[]): RuleTxRow[] {
  if (!ids.length) return [];
  return db
    .prepare(
      `${ROW_COLUMNS} FROM json_each(?) j CROSS JOIN transactions t ON t.id=j.value
 WHERE ${VISIBLE}`,
    )
    .all(JSON.stringify(ids)) as Row[];
}

function loadRows(db: Db, ids: readonly string[] | null): Row[] {
  if (ids === null)
    return db
      .prepare(
        `${ROW_COLUMNS} FROM transactions t WHERE ${SHOWN}
 ORDER BY t.date DESC, t.id ASC`,
      )
      .all() as Row[];
  return loadRuleRows(db, ids);
}

type Link = { id: string; tagId: string; source: string };
type Tags = { live: Link[]; removed: Set<string> };

function loadTags(db: Db, ids: readonly string[] | null) {
  const select = `SELECT x.id, x.transaction_id AS transactionId, x.tag_id AS tagId,
 x.tag_source AS source, x.deleted_at AS deletedAt`;
  // One query for each partial index, so that a few rows are looked up.
  const rows = ["x.deleted_at IS NULL", "x.tag_source='removed'"].flatMap(
    (kept) =>
      (ids === null
        ? db.prepare(`${select} FROM transaction_tags x WHERE ${kept}`).all()
        : db
            .prepare(
              `${select} FROM json_each(?) j CROSS JOIN transaction_tags x
 ON x.transaction_id=j.value WHERE ${kept}`,
            )
            .all(JSON.stringify(ids))) as (Link & {
        transactionId: string;
        deletedAt: string | null;
      })[],
  );
  const tags = new Map<string, Tags>();
  for (const row of rows) {
    let entry = tags.get(row.transactionId);
    if (!entry)
      tags.set(row.transactionId, (entry = { live: [], removed: new Set() }));
    if (row.deletedAt === null) entry.live.push(row);
    else entry.removed.add(row.tagId);
  }
  return tags;
}

/** The type the bank's facts give, before anyone's choice or any pairing. */
function bankType(db: Db, sharedAccounts?: ReadonlyMap<string, Account>) {
  const accounts =
    sharedAccounts ??
    new Map(
      (
        db.prepare("SELECT id,kind,currency FROM accounts").all() as Pick<
          Account,
          "id" | "kind" | "currency"
        >[]
      ).map((a) => [a.id, { ...a, balanceCents: null }]),
    );
  const recurring = new Set(
    (
      db
        .prepare(
          `SELECT o.matched_transaction_id FROM recurring_occurrences o
 JOIN recurrings r ON r.id=o.recurring_id
 WHERE o.deleted_at IS NULL AND o.status<>'skipped'
 AND o.matched_transaction_id IS NOT NULL AND coalesce(r.amount_cents,0)<=0`,
        )
        .pluck()
        .all() as string[]
    ).concat(scheduledTaken(db)),
  );
  return (row: Row): TransactionType => {
    const t: Transaction = {
      id: row.id,
      accountId: row.accountId,
      date: row.date,
      amountCents: row.amountCents,
      merchant: row.merchant,
      pending: row.pending === 1,
      categoryId: null,
    };
    if (row.plaidPrimary !== null) t.plaidPrimary = row.plaidPrimary;
    if (row.plaidDetailed !== null) t.plaidDetailed = row.plaidDetailed;
    return baseTyping(t, accounts, recurring, undefined).type;
  };
}

export interface RuleShared {
  categories: Set<string>;
  accounts: Map<string, Account>;
  liveAccounts: Set<string>;
  providerKeys: ReadonlyMap<string, string>;
}

type Plan = {
  row: Row;
  /** Columns to write. A value always comes before its source. */
  set: Record<string, string | number | null>;
  addTags: string[];
  removeTags: Link[];
  liveTags: string[];
  held: Held[];
  /** Whether the watched rule matched. */
  matched: boolean;
};

const chosen = (source: string) => source === "user" || source === "agent";

/** What a rule's conditions read, and which of it a person has chosen. */
function subjects(
  db: Db,
  rules: readonly Rule[],
  accounts?: ReadonlyMap<string, Account>,
) {
  const usesType = rules.some((r) =>
    conditionList(r.conditions).some((c) => c.field === "type"),
  );
  const typeOf =
    usesType || rules.some((r) => r.actions.categoryId)
      ? bankType(db, accounts)
      : null;
  return (row: Row) => {
    const bankMerchant =
      row.merchantSource === "provider"
        ? row.merchant
        : (row.bankMerchant ?? (row.description || row.merchant));
    const merchantByUser = chosen(row.merchantSource);
    const noteByUser =
      chosen(row.notesSource) ||
      (row.notesSource === "none" && row.notes !== null);
    return {
      bankMerchant,
      merchantByUser,
      noteByUser,
      typeOf,
      subject: {
        description: row.description,
        merchant: merchantByUser ? row.merchant : bankMerchant,
        merchantByUser,
        amountCents: row.amountCents,
        accountId: row.accountId,
        type: (row.userType as TransactionType | null) ?? typeOf?.(row) ?? null,
        typeByUser: row.userType !== null,
        note: noteByUser && row.notes ? row.notes : row.bankNote,
        noteByUser,
      },
    };
  };
}

/**
 * What differs between the stored rows and what `rules` want. Only rows that
 * would change, that a choice of the user keeps from changing, or that the rule
 * `watch` matches are returned. `only` limits it to values whose choice was
 * just cleared.
 */
function plan(
  db: Db,
  rules: readonly Rule[],
  ids: readonly string[] | null,
  only?: ReadonlySet<Cleared>,
  watch?: string,
  prefetched?: { rows: readonly Row[]; shared: RuleShared },
): Plan[] {
  const rows = prefetched ? prefetched.rows : loadRows(db, ids);
  if (!rows.length) return [];
  const evaluate = compileRules(rules);
  const tags = loadTags(db, prefetched ? rows.map((r) => r.id) : ids);
  const read = subjects(db, rules, prefetched?.shared.accounts);
  const providerKeys =
    prefetched?.shared.providerKeys ?? loadProviderCategories(db);
  const types = categoryTypes(db);
  const wants = (name: Cleared) => !only || only.has(name);
  const noTags: Tags = { live: [], removed: new Set() };
  const plans: Plan[] = [];
  for (const row of rows) {
    const { subject, bankMerchant, merchantByUser, noteByUser, typeOf } =
      read(row);
    const outcome = evaluate(subject);

    const set: Plan["set"] = {};
    const held: Held[] = [];
    const hold = (what: Held, blocked: boolean) => {
      if (blocked) held.push(what);
    };
    // A user's split is their choice of categories.
    if (wants("category")) {
      // A rule's category is only for rows of its type. The type is worked out
      // afresh, not read back, so that a second run finds the same.
      const wish = outcome.categoryId;
      const want =
        wish &&
        fits(types, wish, row.userType ?? outcome.type ?? typeOf?.(row) ?? null)
          ? wish
          : undefined;
      if (chosen(row.categorySource) || row.split)
        hold(
          row.split ? "split" : "category",
          want !== undefined && want !== row.categoryId,
        );
      else if (want !== undefined) {
        if (want !== row.categoryId) {
          set.category_id = want;
          set.category_source = "rule";
        }
      } else if (row.categorySource === "rule") {
        const back = bankCategory(providerKeys, row);
        set.category_id = back;
        set.category_source = back ? "provider" : "none";
      }
    }
    if (wants("merchant")) {
      const want = outcome.merchant;
      if (merchantByUser)
        hold("merchant", want !== undefined && want !== row.merchant);
      else if (want !== undefined) {
        if (want !== row.merchant) {
          set.merchant = want;
          set.merchant_source = "rule";
        }
      } else if (row.merchantSource === "rule") {
        set.merchant = bankMerchant;
        set.merchant_source = "provider";
      }
    }
    if (wants("notes")) {
      const want = outcome.note;
      if (noteByUser) hold("notes", want !== undefined && want !== row.notes);
      else if (want !== undefined) {
        if (want !== row.notes) {
          set.notes = want;
          set.notes_source = "rule";
        }
      } else if (row.notesSource === "rule" && row.notes !== null) {
        set.notes = null;
        set.notes_source = "none";
      }
    }
    for (const field of ["excluded", "reviewed"] as const) {
      if (!wants(field)) continue;
      const source = row[`${field}Source`];
      const value = row[field];
      const want =
        outcome[field] === undefined ? undefined : Number(outcome[field]);
      if (chosen(source) || (source === "none" && value === 1))
        hold(field, want !== undefined && want !== value);
      else if (want !== undefined) {
        if (want !== value) {
          set[field] = want;
          set[field + "_source"] = "rule";
        }
      } else if (source === "rule" && value === 1) {
        set[field] = 0;
        set[field + "_source"] = "none";
      }
    }
    if (wants("type")) {
      if (row.userType !== null)
        hold(
          "type",
          outcome.type !== undefined && outcome.type !== row.userType,
        );
      else if ((outcome.type ?? null) !== row.ruleType)
        set.rule_type = outcome.type ?? null;
    }

    const own = tags.get(row.id) ?? noTags;
    const addTags: string[] = [];
    let removeTags: Link[] = [];
    if (!only) {
      for (const tagId of outcome.tags) {
        if (own.live.some((link) => link.tagId === tagId)) continue;
        if (own.removed.has(tagId)) hold("tags", !held.includes("tags"));
        else addTags.push(tagId);
      }
      removeTags = own.live.filter(
        (link) => link.source === "rule" && !outcome.tags.includes(link.tagId),
      );
    }

    const matched = watch === undefined || outcome.matched.includes(watch);
    if (
      held.length ||
      addTags.length ||
      removeTags.length ||
      Object.keys(set).length ||
      (watch !== undefined && matched)
    )
      plans.push({
        row,
        set,
        addTags,
        removeTags,
        liveTags: own.live.map((link) => link.tagId),
        held,
        matched,
      });
  }
  return plans;
}

const changes = (p: Plan) =>
  p.addTags.length > 0 ||
  p.removeTags.length > 0 ||
  Object.keys(p.set).length > 0;

function mutations(plans: readonly Plan[]): Mutation[] {
  const now = new Date().toISOString();
  return plans.flatMap((p): Mutation[] => [
    ...Object.entries(p.set).map(([field, value]) => ({
      entity: "transactions",
      rowId: p.row.id,
      field,
      value,
    })),
    ...p.removeTags.map((link) => ({
      entity: "transaction_tags",
      rowId: link.id,
      field: "deleted_at",
      value: now,
    })),
    ...p.addTags.map((tagId) => ({
      entity: "transaction_tags",
      rowId: randomUUIDv7(),
      create: { transaction_id: p.row.id, tag_id: tagId, tag_source: "rule" },
    })),
  ]);
}

const active = (rules: Loaded): Rule[] =>
  rules.filter((r) => r.rule.enabled).map((r) => r.rule);

/**
 * The rule changes to put in the same batch as the clearing of a choice, so
 * that the rules' result comes back with it.
 */
export function ruleChanges(
  db: Db,
  ids: readonly string[],
  cleared: readonly Cleared[],
): Mutation[] {
  const rules = loadRules(db);
  switchOff(db, rules);
  return mutations(plan(db, active(rules), ids, new Set(cleared)));
}

export function adoptPendingSources(db: Db, ids: readonly string[]) {
  if (!ids.length) return;
  adoptSources(db, JSON.stringify(ids));
}

/**
 * A posted row takes over from its pending row, and the sync copies the values
 * across. This brings along who set them.
 */
function adoptSources(db: Db, ids: string) {
  const fields = ["notes", "excluded", "reviewed"];
  const due = (f: string) =>
    `(t.${f}_source='none' AND p.${f}_source<>'none' AND t.${f} IS p.${f})`;
  db.prepare(
    `UPDATE transactions AS t SET ${fields
      .map(
        (f) =>
          `${f}_source=CASE WHEN ${due(f)} THEN p.${f}_source ELSE t.${f}_source END`,
      )
      .join(",")}
 FROM transactions p WHERE p.id=t.pending_transaction_id
 AND t.id IN (SELECT value FROM json_each(?)) AND (${fields.map(due).join(" OR ")})`,
  ).run(ids);
  // Tags taken off the pending row stay off.
  db.prepare(
    `INSERT INTO transaction_tags(transaction_id,tag_id,tag_source,deleted_at)
 SELECT t.id, x.tag_id, 'removed', max(x.deleted_at)
 FROM json_each(?) j CROSS JOIN transactions t ON t.id=j.value
 JOIN transaction_tags x ON x.transaction_id=t.pending_transaction_id
  AND x.tag_source='removed'
 WHERE NOT EXISTS(SELECT 1 FROM transaction_tags y
  WHERE y.transaction_id=t.id AND y.tag_id=x.tag_id AND y.deleted_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM transaction_tags z
  WHERE z.transaction_id=t.id AND z.tag_id=x.tag_id AND z.tag_source='removed')
 GROUP BY t.id, x.tag_id`,
  ).run(ids);
}

/** Writes the plans straight to the rows, without audit entries. */
function writePlans(db: Db, plans: readonly Plan[]) {
  const updates = new Map<string, ReturnType<Db["prepare"]>>();
  const addTag = db.prepare(
    "INSERT INTO transaction_tags(transaction_id,tag_id,tag_source) VALUES(?,?,'rule')",
  );
  const removeTag = db.prepare(
    "UPDATE transaction_tags SET deleted_at=? WHERE id=?",
  );
  const now = new Date().toISOString();
  for (const p of plans) {
    const columns = Object.keys(p.set);
    if (columns.includes("merchant")) keepBankMerchant(db, p.row.id);
    if (columns.length) {
      const key = columns.join();
      let update = updates.get(key);
      if (!update)
        updates.set(
          key,
          (update = db.prepare(
            `UPDATE transactions SET ${columns.map((c) => c + "=?")} WHERE id=?`,
          )),
        );
      update.run([...Object.values(p.set), p.row.id]);
    }
    for (const link of p.removeTags) removeTag.run(now, link.id);
    for (const tagId of p.addTags) addTag.run(p.row.id, tagId);
  }
}

/**
 * Runs the rules on already-loaded rows inside the caller's transaction,
 * reusing shared catalog/account lookups from `afterSync`.
 */
export function applyRulesShared(
  db: Db,
  rows: readonly RuleTxRow[],
  shared: RuleShared,
): { changed: number; merchants: string[] } {
  const rules = loadRules(db, {
    categories: shared.categories,
    tags: liveIds(db, "tags"),
    accounts: shared.liveAccounts,
  });
  switchOff(db, rules);
  if (!rows.length) return { changed: 0, merchants: [] };
  const activeRules = active(rules);
  if (
    !activeRules.length &&
    !rows.some(
      (r) =>
        r.categorySource === "rule" ||
        r.merchantSource === "rule" ||
        r.notesSource === "rule" ||
        r.excludedSource === "rule" ||
        r.reviewedSource === "rule" ||
        r.ruleType !== null,
    )
  ) {
    // Still check for rule-added tags only if any exist on these rows.
    const hasRuleTag = db
      .prepare(
        `SELECT 1 FROM json_each(?) j CROSS JOIN transaction_tags x
         ON x.transaction_id=j.value WHERE x.deleted_at IS NULL AND x.tag_source='rule' LIMIT 1`,
      )
      .get(JSON.stringify(rows.map((r) => r.id)));
    if (!hasRuleTag) return { changed: 0, merchants: [] };
  }
  const plans = plan(db, activeRules, null, undefined, undefined, {
    rows,
    shared,
  }).filter(changes);
  writePlans(db, plans);
  const merchants: string[] = [];
  for (const p of plans) {
    if (typeof p.set.merchant === "string") {
      merchants.push(p.row.merchant, p.set.merchant);
    }
  }
  return { changed: plans.length, merchants };
}

/**
 * Runs the rules on new and changed transactions. Call it in the transaction
 * that changed them, then `retype(db)` in the same one. Like the sync itself it
 * writes no audit entries. Running it again changes nothing.
 */
export function applyRules(db: Db, transactionIds: readonly string[]) {
  return write(db, () => {
    const rules = loadRules(db);
    switchOff(db, rules);
    if (!transactionIds.length) return { changed: 0 };
    adoptSources(db, JSON.stringify(transactionIds));
    const plans = plan(db, active(rules), [...new Set(transactionIds)]).filter(
      changes,
    );
    writePlans(db, plans);
    return { changed: plans.length };
  });
}

// Applying to history.

/** The saved rules, with the draft in its place. */
function withDraft(db: Db, rules: Loaded, draft: RuleDraft): Rule[] {
  // While it is being written a draft may do nothing yet: its matches show.
  const actions = Object.keys(draft.actions).length
    ? draft.actions
    : { reviewed: true };
  checkDefinition(db, draft.conditions, actions);
  const rule: Rule = {
    id: draft.id ?? "draft",
    conditions: draft.conditions,
    actions: draft.actions,
    stop: draft.stop ?? false,
  };
  const enabled = draft.enabled ?? true;
  if (draft.id !== undefined && !rules.some((r) => r.rule.id === draft.id))
    throw new RuleError(404, "That rule does not exist.", "id");
  const list = rules.flatMap(({ rule: saved }) => {
    if (saved.id === draft.id) return enabled ? [rule] : [];
    return saved.enabled ? [saved] : [];
  });
  // A rule that was off and is being switched on keeps its place.
  if (draft.id === undefined) return enabled ? [...list, rule] : list;
  const order = rules.map((r) => r.rule.id);
  return list.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

/** Changes whenever what would be written, or what is held back, changes. */
function tokenFor(plans: readonly Plan[]) {
  const hash = createHash("sha256");
  for (const p of plans) {
    if (!changes(p)) {
      if (!p.held.length) continue;
      hash.update("held " + p.row.id);
      continue;
    }
    const row = p.row as unknown as Record<string, unknown>;
    hash.update(
      JSON.stringify([
        p.row.id,
        Object.entries(p.set).map(([column, value]) => [
          column,
          row[column.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())],
          value,
        ]),
        p.addTags,
        p.removeTags.map((link) => link.id),
        p.held.length > 0,
      ]),
    );
  }
  return hash.digest("hex");
}

const stale = () =>
  new RuleError(
    409,
    "Your data has changed since the preview. Preview again.",
    "token",
  );

const rollback = new Error("rollback");

/**
 * The type each sampled row would end up with. Typing decides it, so the rows
 * are written, typed and put back. The other side of a possible transfer is
 * written too, since pairing reads both.
 */
function typesAfter(db: Db, sample: readonly Plan[], plans: readonly Plan[]) {
  const types = new Map<string, string | null>();
  if (!sample.length) return types;
  const partners = plans.filter((p) =>
    sample.some(
      ({ row }) =>
        row.accountId !== p.row.accountId &&
        row.amountCents === -p.row.amountCents &&
        Math.abs(Date.parse(row.date) - Date.parse(p.row.date)) <=
          TRANSFER_WINDOW_DAYS * 86_400_000,
    ),
  );
  try {
    write(db, () => {
      writePlans(db, [...new Set([...sample, ...partners])].filter(changes));
      retype(db);
      const read = db.prepare("SELECT type FROM transactions WHERE id=?");
      for (const { row } of sample)
        types.set(row.id, read.pluck().get(row.id) as string | null);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
  return types;
}

function sampleOf(p: Plan, typeAfter: string | null): RuleSample {
  const { row, set } = p;
  const before: RuleValues = {
    merchant: row.merchant,
    categoryId: row.categoryId,
    type: row.type,
    note: row.notes,
    excluded: row.excluded === 1,
    reviewed: row.reviewed === 1,
    tagIds: p.liveTags,
  };
  const pick = <T>(column: string, current: T) =>
    column in set ? (set[column] as T) : current;
  const removed = new Set(p.removeTags.map((link) => link.tagId));
  return {
    id: row.id,
    date: row.date,
    amountCents: row.amountCents,
    description: row.description,
    before,
    after: {
      merchant: pick("merchant", before.merchant),
      categoryId: pick("category_id", before.categoryId),
      type: typeAfter,
      note: pick("notes", before.note),
      excluded:
        "excluded" in set ? Boolean(set.excluded) : Boolean(before.excluded),
      reviewed:
        "reviewed" in set ? Boolean(set.reviewed) : Boolean(before.reviewed),
      tagIds: [...p.liveTags.filter((id) => !removed.has(id)), ...p.addTags],
    },
    held: p.held,
    matched: p.matched,
  };
}

/**
 * What applying the rules to all history would do. With a draft, as if it were
 * saved. Changes nothing.
 */
export function previewRules(db: Db, draft?: RuleDraft): RulePreview {
  return write(db, () => {
    const rules = loadRules(db);
    const watch = draft && (draft.id ?? "draft");
    const plans = plan(
      db,
      draft ? withDraft(db, rules, draft) : active(rules),
      null,
      undefined,
      watch,
    );
    const changed = plans.filter(changes);
    const own = watch === undefined ? [] : plans.filter((p) => p.matched);
    const ownChanged = own.filter(changes);
    const sample = [
      ...new Set([...ownChanged, ...own, ...changed].slice(0, SAMPLE * 3)),
    ].slice(0, SAMPLE);
    const held = plans.filter((p) => p.held.length);
    const ownHeld = held.filter((p) => p.matched);
    const heldSample = ownHeld.slice(0, HELD_SAMPLE);
    const types = typesAfter(
      db,
      [...new Set([...sample, ...heldSample])],
      changed,
    );
    const shown = (p: Plan) => sampleOf(p, types.get(p.row.id) ?? null);
    return {
      count: changed.length,
      protectedCount: held.length,
      matchCount: watch === undefined ? null : own.length,
      matchChanged: watch === undefined ? null : ownChanged.length,
      matchHeld: watch === undefined ? null : ownHeld.length,
      sample: sample.map(shown),
      heldSample: heldSample.map(shown),
      token: tokenFor(plans),
    };
  });
}

/**
 * How many transactions each rule matches, and on how many of those what it
 * sets is what stands. A rule that is off counts nothing.
 */
export function countRules(db: Db) {
  const rules = active(loadRules(db));
  const counts = new Map(
    rules.map((rule) => [rule.id, { matched: 0, applied: 0 }]),
  );
  if (!rules.length) return counts;
  const actions = new Map(rules.map((rule) => [rule.id, rule.actions]));
  const evaluate = compileRules(rules);
  const read = subjects(db, rules);
  const tags = loadTags(db, null);
  for (const row of loadRows(db, null)) {
    for (const id of evaluate(read(row).subject).matched) {
      const count = counts.get(id)!;
      count.matched++;
      if (stands(row, tags.get(row.id), actions.get(id)!)) count.applied++;
    }
  }
  return counts;
}

/** Whether any of what a rule sets is what the transaction shows. */
const stands = (row: Row, tags: Tags | undefined, a: RuleActions) =>
  (a.categoryId !== undefined &&
    !row.split &&
    row.categoryId === a.categoryId) ||
  (a.merchant !== undefined && row.merchant === a.merchant) ||
  (a.note !== undefined && row.notes === a.note) ||
  (a.type !== undefined && row.type === a.type) ||
  (a.excluded !== undefined && row.excluded === Number(a.excluded)) ||
  (a.reviewed !== undefined && row.reviewed === Number(a.reviewed)) ||
  !!a.tags?.some((id) => tags?.live.some((link) => link.tagId === id));

/** Applies the saved rules to all history, as one batch that can be undone. */
export function applyHistory(
  db: Db,
  token: string,
  actor: Actor = { actor: "user" },
) {
  return write(db, () => {
    const rules = loadRules(db);
    const plans = plan(db, active(rules), null);
    if (tokenFor(plans) !== token) throw stale();
    switchOff(db, rules);
    const changed = plans.filter(changes);
    if (!changed.length) return { count: 0, batch: null };
    const batch = edit(db, actor, [], () => mutations(changed));
    return { count: changed.length, batch };
  });
}
