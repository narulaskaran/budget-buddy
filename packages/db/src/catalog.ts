// Writes for groups and categories. Every change is one audit batch, which
// re-types in the same transaction. Merge never drops a budgeted amount.
import { randomUUIDv7 } from "node:crypto";
import { edit, type Actor } from "./audit.ts";
import type { Db } from "./database.ts";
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
      colour: "Enter a colour as #RRGGBB.",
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
  },
  who: Actor = USER,
) {
  const id = randomUUIDv7();
  const name = text(input.name, "name", NAME, true)!;
  apply(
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
        },
      },
    ],
    who,
  );
  return getCategoryGroup(db, id)!;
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
  },
  who: Actor = USER,
) {
  liveGroup(db, id);
  const changes: Mutation[] = [];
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
  apply(db, changes, who);
  return getCategoryGroup(db, id)!;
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
  apply(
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
  return getCategory(db, id)!;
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
  liveCategory(db, id);
  const changes: Mutation[] = [];
  if (input.groupId !== undefined) {
    liveGroup(db, input.groupId);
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
  apply(db, changes, who);
  return getCategory(db, id)!;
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

function replaceId(text: string, from: string, to: string) {
  return text.split(from).join(to);
}

function addCents(a: number, b: number) {
  const sum = a + b;
  if (!Number.isSafeInteger(sum) || Math.abs(sum) > CENTS_LIMIT)
    throw new CatalogError(400, "Those budget amounts cannot be combined.", {
      amountCents: "The combined budget is too large.",
    });
  return sum;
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
    .all(source, target) as {
    id: string;
    category_id: string;
    from_month: string;
    amount_cents: number;
  }[];
  const targetBase = new Map(
    baselines
      .filter((b) => b.category_id === target)
      .map((b) => [b.from_month, b]),
  );
  for (const row of baselines.filter((b) => b.category_id === source)) {
    const other = targetBase.get(row.from_month);
    if (other) {
      changes.push({
        entity: "budget_baselines",
        rowId: other.id,
        field: "amount_cents",
        value: addCents(other.amount_cents, row.amount_cents),
      });
      changes.push({
        entity: "budget_baselines",
        rowId: row.id,
        field: "deleted_at",
        value: now(),
      });
    } else {
      changes.push({
        entity: "budget_baselines",
        rowId: row.id,
        field: "category_id",
        value: target,
      });
    }
  }
  const overrides = db
    .prepare(
      `SELECT id, category_id, month, amount_cents FROM budget_overrides
       WHERE deleted_at IS NULL AND category_id IN (?,?)`,
    )
    .all(source, target) as {
    id: string;
    category_id: string;
    month: string;
    amount_cents: number;
  }[];
  const targetOver = new Map(
    overrides.filter((o) => o.category_id === target).map((o) => [o.month, o]),
  );
  for (const row of overrides.filter((o) => o.category_id === source)) {
    const other = targetOver.get(row.month);
    if (other) {
      changes.push({
        entity: "budget_overrides",
        rowId: other.id,
        field: "amount_cents",
        value: addCents(other.amount_cents, row.amount_cents),
      });
      changes.push({
        entity: "budget_overrides",
        rowId: row.id,
        field: "deleted_at",
        value: now(),
      });
    } else {
      changes.push({
        entity: "budget_overrides",
        rowId: row.id,
        field: "category_id",
        value: target,
      });
    }
  }
}

function mergeRollover(
  db: Db,
  changes: Mutation[],
  source: string,
  target: string,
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
  if (!from) return;
  const start = !into || from < into ? from : into;
  if (start !== into)
    changes.push({
      entity: "categories",
      rowId: target,
      field: "rollover_start_month",
      value: start,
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
      "SELECT 1 FROM category_provider_keys WHERE category_id=? AND deleted_at IS NULL LIMIT 1",
    ) ||
    hit(
      "SELECT 1 FROM budget_baselines WHERE category_id=? AND deleted_at IS NULL LIMIT 1",
    ) ||
    hit(
      "SELECT 1 FROM budget_overrides WHERE category_id=? AND deleted_at IS NULL LIMIT 1",
    ) ||
    Boolean(
      db
        .prepare(
          "SELECT 1 FROM rules WHERE deleted_at IS NULL AND (conditions LIKE '%'||?||'%' OR actions LIKE '%'||?||'%') LIMIT 1",
        )
        .pluck()
        .get(id, id),
    )
  );
}

function collectCategoryMove(
  db: Db,
  changes: Mutation[],
  source: string,
  target: string,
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
    const conditions = replaceId(rule.conditions, source, target);
    const actions = replaceId(rule.actions, source, target);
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
  mergeRollover(db, changes, source, target);
}

export function mergeCategories(
  db: Db,
  sourceId: string,
  targetId: string,
  who: Actor = USER,
) {
  if (sourceId === targetId)
    throw new CatalogError(400, "Choose a different category to merge into.", {
      intoId: "Choose a different category.",
    });
  liveCategory(db, sourceId);
  liveCategory(db, targetId);
  const changes: Mutation[] = [];
  collectCategoryMove(db, changes, sourceId, targetId);
  changes.push({
    entity: "categories",
    rowId: sourceId,
    field: "deleted_at",
    value: now(),
  });
  apply(db, changes, who);
  return getCategory(db, targetId)!;
}

export function deleteCategory(
  db: Db,
  id: string,
  moveToId: string | undefined,
  who: Actor = USER,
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
    return mergeCategories(db, id, moveToId, who);
  }
  apply(
    db,
    [
      {
        entity: "categories",
        rowId: id,
        field: "deleted_at",
        value: now(),
      },
    ],
    who,
  );
  return { id, deleted: true };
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
  liveGroup(db, targetId);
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
  apply(db, changes, who);
  return getCategoryGroup(db, targetId)!;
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
  apply(db, changes, who);
  return { id, deleted: true };
}
