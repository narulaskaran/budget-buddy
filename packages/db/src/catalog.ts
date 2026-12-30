// Writes for groups and categories. Every change is one audit batch, which
// re-types in the same transaction. Merge never drops a budgeted amount.
import { randomUUIDv7 } from "node:crypto";
import { edit, type Actor } from "./audit.ts";
import type { TransactionType } from "@budget-buddy/domain";
import type { Db } from "./database.ts";
import { isType } from "./category-types.ts";
import { getCategory, getCategoryGroup } from "./categories.ts";

export class CatalogError extends Error {
  status: number;
  fields?: Record<string, string>;
  constructor(
    status: number,
    message: string,
    fields?: Record<string, string>,
  ) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

type Change = {
  entity: string;
  rowId: string;
  field: string;
  value: string | number | null;
};
type Creation = {
  entity: string;
  rowId: string;
  create: Record<string, string | number | null>;
};
type Mutation = Change | Creation;

const USER: Actor = { actor: "user" };
const NAME = 80;
const EMOJI = 16;
const COLOUR = /^#[0-9A-Fa-f]{6}$/;
const CENTS_LIMIT = 1_000_000_000_000;

const now = () => new Date().toISOString();

function text(
  value: string | undefined,
  field: string,
  max: number,
  required = false,
) {
  if (value === undefined) {
    if (required)
      throw new CatalogError(400, "Check the highlighted fields.", {
        [field]: "Enter " + field + ".",
      });
    return;
  }
  const trimmed = value.trim();
  if (!trimmed)
    throw new CatalogError(400, "Check the highlighted fields.", {
      [field]: "Enter " + field + ".",
    });
  if (trimmed.length > max)
    throw new CatalogError(400, "Check the highlighted fields.", {
      [field]: field + " must be at most " + max + ".",
    });
  return trimmed;
}

function colour(value: string | null | undefined) {
  if (value === undefined) return;
  if (value === null || value === "") return null;
  if (!COLOUR.test(value))
    throw new CatalogError(400, "Check the highlighted fields.", {
      colour: "Enter a color as #RRGGBB.",
    });
  return value;
}

function liveGroup(db: Db, id: string) {
  const group = getCategoryGroup(db, id);
  if (!group)
    throw new CatalogError(404, "That group does not exist.", {
      id: "Choose a group that exists.",
    });
  return group;
}

function liveCategory(db: Db, id: string) {
  const category = getCategory(db, id);
  if (!category)
    throw new CatalogError(404, "That category does not exist.", {
      id: "Choose a category that exists.",
    });
  return category;
}

function groupType(value: unknown): TransactionType {
  if (!isType(value))
    throw new CatalogError(400, "Check the highlighted fields.", {
      type: "Choose spending, income or transfer.",
    });
  return value;
}

/**
 * Refuses to turn these categories into another type while transactions of
 * their own type are filed there, since those would no longer fit.
 */
function mayBecome(
  db: Db,
  ids: readonly string[],
  from: TransactionType,
  to: TransactionType,
  field: string,
) {
  if (from === to) return;
  const filed = db
    .prepare(
      `SELECT EXISTS(SELECT 1 FROM transactions t WHERE t.deleted_at IS NULL
  AND t.type=@from AND t.category_id IN (SELECT value FROM json_each(@ids)))
 OR EXISTS(SELECT 1 FROM transaction_splits s JOIN transactions t ON t.id=s.transaction_id
  WHERE s.deleted_at IS NULL AND t.deleted_at IS NULL AND t.type=@from
  AND s.category_id IN (SELECT value FROM json_each(@ids)))`,
    )
    .pluck()
    .get({ from, ids: JSON.stringify(ids) });
  if (filed)
    throw new CatalogError(
      400,
      "Transactions filed here are of another type. Move them to other categories first.",
      {
        [field]: "This would leave transactions in a category of another type.",
      },
    );
}

function nextPosition(
  db: Db,
  table: "category_groups" | "categories",
  groupId?: string,
) {
  const sql =
    table === "categories"
      ? "SELECT coalesce(max(position),-1)+1 FROM categories WHERE deleted_at IS NULL AND group_id=?"
      : "SELECT coalesce(max(position),-1)+1 FROM category_groups WHERE deleted_at IS NULL";
  return (
    table === "categories"
      ? db.prepare(sql).pluck().get(groupId)
      : db.prepare(sql).pluck().get()
  ) as number;
}

function apply(db: Db, changes: Mutation[], who: Actor = USER) {
  if (!changes.length) return null;
  return edit(db, who, changes);
}

export function createGroup(
  db: Db,
  input: {
    name: string;
    emoji?: string | null;
    colour?: string | null;
    position?: number;
    excluded?: boolean;
    type?: TransactionType;
  },
  who: Actor = USER,
) {
  const id = randomUUIDv7();
  const name = text(input.name, "name", NAME, true)!;
  const batch = apply(
    db,
    [
      {
        entity: "category_groups",
        rowId: id,
        create: {
          name,
          emoji: input.emoji
            ? (text(input.emoji, "emoji", EMOJI) ?? null)
            : null,
          colour: colour(input.colour) ?? null,
          position: input.position ?? nextPosition(db, "category_groups"),
          excluded: Number(input.excluded ?? false),
          type: groupType(input.type ?? "regular"),
        },
      },
    ],
    who,
  );
  return { ...getCategoryGroup(db, id)!, batch };
}

export function updateGroup(
  db: Db,
  id: string,
  input: {
    name?: string;
    emoji?: string | null;
    colour?: string | null;
    position?: number;
    excluded?: boolean;
    type?: TransactionType;
  },
  who: Actor = USER,
) {
  const group = liveGroup(db, id);
  const changes: Mutation[] = [];
  if (input.type !== undefined) {
    const value = groupType(input.type);
    const inside = group.categories.map((c) => c.id);
    mayBecome(db, inside, group.type, value, "type");
    changes.push({
      entity: "category_groups",
      rowId: id,
      field: "type",
      value,
    });
  }
  if (input.name !== undefined)
    changes.push({
      entity: "category_groups",
      rowId: id,
      field: "name",
      value: text(input.name, "name", NAME, true)!,
    });
  if (input.emoji !== undefined)
    changes.push({
      entity: "category_groups",
      rowId: id,
      field: "emoji",
      value:
        input.emoji === null || input.emoji === ""
          ? null
          : text(input.emoji, "emoji", EMOJI)!,
    });
  if (input.colour !== undefined)
    changes.push({
      entity: "category_groups",
      rowId: id,
      field: "colour",
      value: colour(input.colour) ?? null,
    });
  if (input.position !== undefined) {
    if (!Number.isInteger(input.position) || input.position < 0)
      throw new CatalogError(400, "Check the highlighted fields.", {
        position: "Enter a whole position.",
      });
    changes.push({
      entity: "category_groups",
      rowId: id,
      field: "position",
      value: input.position,
    });
  }
  if (input.excluded !== undefined)
    changes.push({
      entity: "category_groups",
      rowId: id,
      field: "excluded",
      value: Number(input.excluded),
    });
  const batch = apply(db, changes, who);
  return { ...getCategoryGroup(db, id)!, batch };
}

export function createCategory(
  db: Db,
  input: {
    groupId: string;
    name: string;
    emoji?: string | null;
    colour?: string | null;
    position?: number;
    excluded?: boolean;
  },
  who: Actor = USER,
) {
  liveGroup(db, input.groupId);
  const id = randomUUIDv7();
  const batch = apply(
    db,
    [
      {
        entity: "categories",
        rowId: id,
        create: {
          group_id: input.groupId,
          name: text(input.name, "name", NAME, true)!,
          emoji: input.emoji
            ? (text(input.emoji, "emoji", EMOJI) ?? null)
            : null,
          colour: colour(input.colour) ?? null,
          position:
            input.position ?? nextPosition(db, "categories", input.groupId),
          excluded: Number(input.excluded ?? false),
        },
      },
    ],
    who,
  );
  return { ...getCategory(db, id)!, batch };
}

export function updateCategory(
  db: Db,
  id: string,
  input: {
    groupId?: string;
    name?: string;
    emoji?: string | null;
    colour?: string | null;
    position?: number;
    excluded?: boolean;
  },
  who: Actor = USER,
) {
  const { type } = liveCategory(db, id);
  const changes: Mutation[] = [];
  if (input.groupId !== undefined) {
    const group = liveGroup(db, input.groupId);
    mayBecome(db, [id], type, group.type, "groupId");
    changes.push({
      entity: "categories",
      rowId: id,
      field: "group_id",
      value: input.groupId,
    });
  }
  if (input.name !== undefined)
    changes.push({
      entity: "categories",
      rowId: id,
      field: "name",
      value: text(input.name, "name", NAME, true)!,
    });
  if (input.emoji !== undefined)
    changes.push({
      entity: "categories",
      rowId: id,
      field: "emoji",
      value:
        input.emoji === null || input.emoji === ""
          ? null
          : text(input.emoji, "emoji", EMOJI)!,
    });
  if (input.colour !== undefined)
    changes.push({
      entity: "categories",
      rowId: id,
      field: "colour",
      value: colour(input.colour) ?? null,
    });
  if (input.position !== undefined) {
    if (!Number.isInteger(input.position) || input.position < 0)
      throw new CatalogError(400, "Check the highlighted fields.", {
        position: "Enter a whole position.",
      });
    changes.push({
      entity: "categories",
      rowId: id,
      field: "position",
      value: input.position,
    });
  }
  if (input.excluded !== undefined)
    changes.push({
      entity: "categories",
      rowId: id,
      field: "excluded",
      value: Number(input.excluded),
    });
  const batch = apply(db, changes, who);
  return { ...getCategory(db, id)!, batch };
}

function ids(db: Db, sql: string, source: string): { id: string }[] {
  return db.prepare(sql).all(source) as { id: string }[];
}

function moveField(
  changes: Mutation[],
  entity: string,
  rows: { id: string }[],
  field: string,
  value: string,
) {
  for (const row of rows) changes.push({ entity, rowId: row.id, field, value });
}

const CATEGORY_FIELDS = new Set(["categoryId", "category_id", "category"]);

function replaceCategoryFields(
  value: unknown,
  from: string,
  to: string,
): unknown {
  if (Array.isArray(value))
    return value.map((item) => replaceCategoryFields(item, from, to));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value))
      out[key] =
        CATEGORY_FIELDS.has(key) && item === from
          ? to
          : replaceCategoryFields(item, from, to);
    return out;
  }
  return value;
}

function rewriteRuleJson(text: string, from: string, to: string) {
  try {
    const parsed = JSON.parse(text) as unknown;
    const next = replaceCategoryFields(parsed, from, to);
    return JSON.stringify(next) === JSON.stringify(parsed)
      ? text
      : JSON.stringify(next);
  } catch {
    return text;
  }
}

function ruleMentionsCategory(text: string, id: string): boolean {
  try {
    const walk = (value: unknown): boolean => {
      if (Array.isArray(value)) return value.some(walk);
      if (value && typeof value === "object")
        return Object.entries(value).some(
          ([key, item]) =>
            (CATEGORY_FIELDS.has(key) && item === id) || walk(item),
        );
      return false;
    };
    return walk(JSON.parse(text));
  } catch {
    return false;
  }
}

function addCents(a: number, b: number) {
  const sum = a + b;
  if (!Number.isSafeInteger(sum) || Math.abs(sum) > CENTS_LIMIT)
    throw new CatalogError(400, "Those budget amounts cannot be combined.", {
      amountCents: "The combined budget is too large.",
    });
  return sum;
}

type BaselineRow = {
  id: string;
  category_id: string;
  from_month: string;
  amount_cents: number;
};
type OverrideRow = {
  id: string;
  category_id: string;
  month: string;
  amount_cents: number;
};

function baselineInForce(
  rows: BaselineRow[],
  categoryId: string,
  month: string,
) {
  const past = rows
    .filter((row) => row.category_id === categoryId && row.from_month <= month)
    .sort((a, b) => (a.from_month < b.from_month ? -1 : 1));
  return past.at(-1)?.amount_cents ?? 0;
}

function amountInForce(
  baselines: BaselineRow[],
  overrides: OverrideRow[],
  categoryId: string,
  month: string,
) {
  const override = overrides.find(
    (row) => row.category_id === categoryId && row.month === month,
  );
  return override
    ? override.amount_cents
    : baselineInForce(baselines, categoryId, month);
}

function mergeBudgets(
  db: Db,
  changes: Mutation[],
  source: string,
  target: string,
) {
  const baselines = db
    .prepare(
      `SELECT id, category_id, from_month, amount_cents FROM budget_baselines
       WHERE deleted_at IS NULL AND category_id IN (?,?)`,
    )
    .all(source, target) as BaselineRow[];
  const overrides = db
    .prepare(
      `SELECT id, category_id, month, amount_cents FROM budget_overrides
       WHERE deleted_at IS NULL AND category_id IN (?,?)`,
    )
    .all(source, target) as OverrideRow[];
  const fromMonths = [
    ...new Set(baselines.map((row) => row.from_month)),
  ].sort();
  const targetBase = new Map(
    baselines
      .filter((row) => row.category_id === target)
      .map((row) => [row.from_month, row]),
  );
  for (const month of fromMonths) {
    const amount = addCents(
      baselineInForce(baselines, source, month),
      baselineInForce(baselines, target, month),
    );
    const existing = targetBase.get(month);
    if (existing)
      changes.push({
        entity: "budget_baselines",
        rowId: existing.id,
        field: "amount_cents",
        value: amount,
      });
    else
      changes.push({
        entity: "budget_baselines",
        rowId: randomUUIDv7(),
        create: {
          category_id: target,
          from_month: month,
          amount_cents: amount,
        },
      });
  }
  for (const row of baselines.filter((item) => item.category_id === source))
    changes.push({
      entity: "budget_baselines",
      rowId: row.id,
      field: "deleted_at",
      value: now(),
    });
  const overrideMonths = [...new Set(overrides.map((row) => row.month))].sort();
  const targetOver = new Map(
    overrides
      .filter((row) => row.category_id === target)
      .map((row) => [row.month, row]),
  );
  for (const month of overrideMonths) {
    const amount = addCents(
      amountInForce(baselines, overrides, source, month),
      amountInForce(baselines, overrides, target, month),
    );
    const existing = targetOver.get(month);
    if (existing)
      changes.push({
        entity: "budget_overrides",
        rowId: existing.id,
        field: "amount_cents",
        value: amount,
      });
    else
      changes.push({
        entity: "budget_overrides",
        rowId: randomUUIDv7(),
        create: {
          category_id: target,
          month,
          amount_cents: amount,
        },
      });
  }
  for (const row of overrides.filter((item) => item.category_id === source))
    changes.push({
      entity: "budget_overrides",
      rowId: row.id,
      field: "deleted_at",
      value: now(),
    });
}

function mergeRollover(
  db: Db,
  changes: Mutation[],
  source: string,
  target: string,
  today: string,
) {
  const rows = db
    .prepare(
      `SELECT id, rollover_start_month FROM categories WHERE id IN (?,?)`,
    )
    .all(source, target) as {
    id: string;
    rollover_start_month: string | null;
  }[];
  const from = rows.find((r) => r.id === source)?.rollover_start_month ?? null;
  const into = rows.find((r) => r.id === target)?.rollover_start_month ?? null;
  if (from === into) return;
  if (!into) return;
  const current = today.slice(0, 7);
  if (into !== current)
    changes.push({
      entity: "categories",
      rowId: target,
      field: "rollover_start_month",
      value: current,
    });
}

function categoryInUse(db: Db, id: string) {
  const hit = (sql: string) => Boolean(db.prepare(sql).pluck().get(id));
  return (
    hit("SELECT 1 FROM transactions WHERE category_id=? LIMIT 1") ||
    hit(
      "SELECT 1 FROM transaction_splits WHERE category_id=? AND deleted_at IS NULL LIMIT 1",
    ) ||
    hit(
      "SELECT 1 FROM recurrings WHERE category_id=? AND deleted_at IS NULL LIMIT 1",
    ) ||
    hit(
      "SELECT 1 FROM recurring_occurrences WHERE category_id=? AND deleted_at IS NULL LIMIT 1",
    ) ||
    hit(
      "SELECT 1 FROM scheduled_charges WHERE category_id=? AND deleted_at IS NULL LIMIT 1",
    ) ||
    hit(
      "SELECT 1 FROM budget_baselines WHERE category_id=? AND deleted_at IS NULL LIMIT 1",
    ) ||
    hit(
      "SELECT 1 FROM budget_overrides WHERE category_id=? AND deleted_at IS NULL LIMIT 1",
    ) ||
    hit(
      "SELECT 1 FROM ai_suggestions WHERE category_id=? AND deleted_at IS NULL LIMIT 1",
    ) ||
    (
      db
        .prepare(
          "SELECT conditions, actions FROM rules WHERE deleted_at IS NULL",
        )
        .all() as { conditions: string; actions: string }[]
    ).some(
      (rule) =>
        ruleMentionsCategory(rule.conditions, id) ||
        ruleMentionsCategory(rule.actions, id),
    )
  );
}

function collectCategoryMove(
  db: Db,
  changes: Mutation[],
  source: string,
  target: string,
  today: string,
) {
  moveField(
    changes,
    "transactions",
    ids(db, "SELECT id FROM transactions WHERE category_id=?", source),
    "category_id",
    target,
  );
  moveField(
    changes,
    "transaction_splits",
    ids(
      db,
      "SELECT id FROM transaction_splits WHERE category_id=? AND deleted_at IS NULL",
      source,
    ),
    "category_id",
    target,
  );
  moveField(
    changes,
    "recurrings",
    ids(
      db,
      "SELECT id FROM recurrings WHERE category_id=? AND deleted_at IS NULL",
      source,
    ),
    "category_id",
    target,
  );
  moveField(
    changes,
    "recurring_occurrences",
    ids(
      db,
      "SELECT id FROM recurring_occurrences WHERE category_id=? AND deleted_at IS NULL",
      source,
    ),
    "category_id",
    target,
  );
  moveField(
    changes,
    "scheduled_charges",
    ids(
      db,
      "SELECT id FROM scheduled_charges WHERE category_id=? AND deleted_at IS NULL",
      source,
    ),
    "category_id",
    target,
  );
  moveField(
    changes,
    "ai_suggestions",
    ids(
      db,
      "SELECT id FROM ai_suggestions WHERE category_id=? AND deleted_at IS NULL",
      source,
    ),
    "category_id",
    target,
  );
  moveField(
    changes,
    "category_provider_keys",
    ids(
      db,
      "SELECT id FROM category_provider_keys WHERE category_id=? AND deleted_at IS NULL",
      source,
    ),
    "category_id",
    target,
  );
  for (const rule of db
    .prepare(
      "SELECT id, conditions, actions FROM rules WHERE deleted_at IS NULL",
    )
    .all() as { id: string; conditions: string; actions: string }[]) {
    const conditions = rewriteRuleJson(rule.conditions, source, target);
    const actions = rewriteRuleJson(rule.actions, source, target);
    if (conditions !== rule.conditions)
      changes.push({
        entity: "rules",
        rowId: rule.id,
        field: "conditions",
        value: conditions,
      });
    if (actions !== rule.actions)
      changes.push({
        entity: "rules",
        rowId: rule.id,
        field: "actions",
        value: actions,
      });
  }
  mergeBudgets(db, changes, source, target);
  mergeRollover(db, changes, source, target, today);
}

export function mergeCategories(
  db: Db,
  sourceId: string,
  targetId: string,
  who: Actor = USER,
  today = new Date().toISOString().slice(0, 10),
) {
  if (sourceId === targetId)
    throw new CatalogError(400, "Choose a different category to merge into.", {
      intoId: "Choose a different category.",
    });
  // Rules and budgets move too, and those can't follow to another type.
  if (liveCategory(db, sourceId).type !== liveCategory(db, targetId).type)
    throw new CatalogError(400, "Choose a category of the same type.", {
      intoId: "Choose a category of the same type.",
    });
  const changes: Mutation[] = [];
  collectCategoryMove(db, changes, sourceId, targetId, today);
  changes.push({
    entity: "categories",
    rowId: sourceId,
    field: "deleted_at",
    value: now(),
  });
  const batch = apply(db, changes, who);
  return { ...getCategory(db, targetId)!, batch };
}

export function deleteCategory(
  db: Db,
  id: string,
  moveToId: string | undefined,
  who: Actor = USER,
  today = new Date().toISOString().slice(0, 10),
) {
  liveCategory(db, id);
  if (categoryInUse(db, id)) {
    if (!moveToId)
      throw new CatalogError(
        400,
        "Choose where this category's transactions go.",
        { moveToId: "Choose a category to move them to." },
      );
    if (moveToId === id)
      throw new CatalogError(400, "Choose a different category.", {
        moveToId: "Choose a different category.",
      });
    return mergeCategories(db, id, moveToId, who, today);
  }
  const changes: Mutation[] = [];
  for (const key of ids(
    db,
    "SELECT id FROM category_provider_keys WHERE category_id=? AND deleted_at IS NULL",
    id,
  ))
    changes.push({
      entity: "category_provider_keys",
      rowId: key.id,
      field: "deleted_at",
      value: now(),
    });
  changes.push({
    entity: "categories",
    rowId: id,
    field: "deleted_at",
    value: now(),
  });
  const batch = apply(db, changes, who);
  return { id, deleted: true, batch };
}

export function mergeGroups(
  db: Db,
  sourceId: string,
  targetId: string,
  who: Actor = USER,
) {
  if (sourceId === targetId)
    throw new CatalogError(400, "Choose a different group to merge into.", {
      intoId: "Choose a different group.",
    });
  const source = liveGroup(db, sourceId);
  mayBecome(
    db,
    source.categories.map((c) => c.id),
    source.type,
    liveGroup(db, targetId).type,
    "intoId",
  );
  const changes: Mutation[] = [];
  for (const category of source.categories)
    changes.push({
      entity: "categories",
      rowId: category.id,
      field: "group_id",
      value: targetId,
    });
  moveField(
    changes,
    "group_provider_keys",
    ids(
      db,
      "SELECT id FROM group_provider_keys WHERE group_id=? AND deleted_at IS NULL",
      sourceId,
    ),
    "group_id",
    targetId,
  );
  changes.push({
    entity: "category_groups",
    rowId: sourceId,
    field: "deleted_at",
    value: now(),
  });
  const batch = apply(db, changes, who);
  return { ...getCategoryGroup(db, targetId)!, batch };
}

export function deleteGroup(db: Db, id: string, who: Actor = USER) {
  const group = liveGroup(db, id);
  if (group.categories.length)
    throw new CatalogError(
      400,
      "Move or merge this group's categories first.",
      { id: "The group still has categories." },
    );
  const changes: Mutation[] = [];
  for (const key of ids(
    db,
    "SELECT id FROM group_provider_keys WHERE group_id=? AND deleted_at IS NULL",
    id,
  ))
    changes.push({
      entity: "group_provider_keys",
      rowId: key.id,
      field: "deleted_at",
      value: now(),
    });
  changes.push({
    entity: "category_groups",
    rowId: id,
    field: "deleted_at",
    value: now(),
  });
  const batch = apply(db, changes, who);
  return { id, deleted: true, batch };
}

/** Every live id once, or the order would leave ties and gaps. */
function sameIds(given: string[], live: string[]) {
  const set = new Set(given);
  if (
    set.size !== given.length ||
    given.length !== live.length ||
    live.some((id) => !set.has(id))
  )
    throw new CatalogError(400, "That list has changed. Try again.", {
      ids: "List every entry exactly once.",
    });
}

function reorder(
  db: Db,
  entity: "category_groups" | "categories",
  live: string[],
  given: string[],
  who: Actor,
) {
  sameIds(given, live);
  return apply(
    db,
    given.map((rowId, value) => ({
      entity,
      rowId,
      field: "position",
      value,
    })),
    who,
  );
}

export function reorderGroups(db: Db, given: string[], who: Actor = USER) {
  const live = db
    .prepare("SELECT id FROM category_groups WHERE deleted_at IS NULL")
    .pluck()
    .all() as string[];
  return { batch: reorder(db, "category_groups", live, given, who) };
}

export function reorderCategories(
  db: Db,
  groupId: string,
  given: string[],
  who: Actor = USER,
) {
  const live = liveGroup(db, groupId).categories.map((c) => c.id);
  return { batch: reorder(db, "categories", live, given, who) };
}

/**
 * What merging or deleting a category would move, to show before it happens.
 * Money is for `month`, and counts the source even while it is excluded, since
 * it counts again wherever it lands.
 */
export function categoryUsage(
  db: Db,
  id: string,
  input: { intoId?: string; month?: string },
  today: string,
) {
  const month = input.month ?? today.slice(0, 7);
  const source = liveCategory(db, id);
  const into = input.intoId ? liveCategory(db, input.intoId) : undefined;
  const rules = db
    .prepare("SELECT conditions, actions FROM rules WHERE deleted_at IS NULL")
    .all() as { conditions: string; actions: string }[];
  // The view's rows are the ones a person sees: no deleted, voided or
  // replaced pending rows, and a split transaction as its parts.
  const transactions = db
    .prepare(
      "SELECT count(DISTINCT transaction_id) FROM v_ledger_lines WHERE category_id=?",
    )
    .pluck()
    .get(id) as number;
  const spent = db
    .prepare(
      `SELECT coalesce(-sum(l.amount_cents),0) FROM v_ledger_lines l
       JOIN transactions t ON t.id=l.transaction_id
       LEFT JOIN transactions p ON p.id=t.refund_of
       LEFT JOIN transaction_splits s ON s.id=l.split_id
       WHERE l.category_id=? AND substr(l.budget_date,1,7)=?
         AND l.pending=0 AND l.type='regular' AND l.is_foreign=0 AND t.excluded=0
         AND (t.inherited_excluded=0 OR (t.refund_of IS NOT NULL AND p.excluded=0 AND p.category_id=l.category_id))
         AND coalesce(s.excluded,0)=0`,
    )
    .pluck()
    .get(id, month) as number;
  const baselines = db
    .prepare(
      `SELECT id, category_id, from_month, amount_cents FROM budget_baselines
       WHERE deleted_at IS NULL AND category_id=?`,
    )
    .all(id) as BaselineRow[];
  const overrides = db
    .prepare(
      `SELECT id, category_id, month, amount_cents FROM budget_overrides
       WHERE deleted_at IS NULL AND category_id=?`,
    )
    .all(id) as OverrideRow[];
  const budgeted =
    overrides.some((row) => row.month === month) ||
    baselines.some((row) => row.from_month <= month);
  const rollover = into?.rolloverStartMonth ?? null;
  return {
    month,
    inUse: categoryInUse(db, id),
    transactions,
    recurrings: db
      .prepare(
        "SELECT count(*) FROM recurrings WHERE category_id=? AND deleted_at IS NULL",
      )
      .pluck()
      .get(id) as number,
    rules: rules.filter(
      (rule) =>
        ruleMentionsCategory(rule.conditions, id) ||
        ruleMentionsCategory(rule.actions, id),
    ).length,
    spentCents: spent,
    budgetCents: budgeted
      ? amountInForce(baselines, overrides, id, month)
      : null,
    /** What moves stops counting. */
    intoExcluded: Boolean(
      into && (into.excluded || getCategoryGroup(db, into.groupId)?.excluded),
    ),
    /** The target's carried amount starts again this month. */
    restartsRollover:
      rollover !== null &&
      rollover !== source.rolloverStartMonth &&
      rollover !== today.slice(0, 7),
  };
}
