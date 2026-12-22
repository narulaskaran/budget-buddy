// Saved views: a question for the analytics engine and how to show the answer.
import { randomUUIDv7 } from "node:crypto";
import {
  SHOWS,
  showsFor,
  type RangeInput,
  type Show,
} from "@budget-buddy/domain";
import type { Page } from "./accounts.ts";
import {
  parseQuery,
  type Dimension,
  type Measure,
  type Query,
} from "./analytics.ts";
import { edit, type Actor, type Creation, type Mutation } from "./audit.ts";
import { afterCursor, decodeCursor, takePage } from "./cursor.ts";
import type { Db } from "./database.ts";
import { filterText, parseFilter, type DateBasis } from "./filters.ts";

/** An analytics query as it was asked, so relative dates stay relative. */
export type SavedQuery = {
  measure: Measure;
  range: RangeInput;
  date?: DateBasis;
  filters?: string;
  includeExcluded?: boolean;
  groupBy?: Dimension[];
  compare?: Query["compare"];
  sort?: Query["sort"];
  limit?: number;
};
export type ViewInput = { name: string; show: string; query: unknown };
/** What a view still asks for, though it is gone. */
export type Missing = {
  kind: "category" | "group" | "account" | "tag";
  id: string;
  name: string | null;
};
export type View = {
  id: string;
  name: string;
  show: Show;
  query: SavedQuery;
  missing: Missing[];
};
type Row = { id: string; name: string; config: string };

export class ViewError extends Error {
  field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

export function readName(name: string) {
  const text = name.trim();
  if (!text) throw new ViewError("name", "Enter a name.");
  if (text.length > 80) throw new ViewError("name", "That name is too long.");
  return text;
}

/** The query in one spelling, and refused if the engine would refuse it. */
function readConfig(show: string, input: unknown, today: string) {
  if (!SHOWS.includes(show as Show))
    throw new ViewError("show", `Enter one of: ${SHOWS.join(", ")}.`);
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new ViewError("query", "Enter a valid query.");
  const raw = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  );
  delete raw.kind;
  parseQuery(raw, today);
  const filters = filterText(parseFilter(raw.filters));
  if (filters) raw.filters = filters;
  else delete raw.filters;
  const query = raw as SavedQuery;
  if (!showsFor(query).includes(show as Show))
    throw new ViewError("show", "That way of showing it doesn’t fit the data.");
  return JSON.stringify({ version: 1, show, query });
}

const TABLES = [
  ["category", "categories", "categories", "name"],
  ["group", "groups", "category_groups", "name"],
  ["account", "accounts", "accounts", "coalesce(user_name, name, kind)"],
  ["tag", "tags", "tags", "name"],
] as const;

function missingFrom(db: Db, query: SavedQuery): Missing[] {
  const asked = new URLSearchParams(query.filters ?? "");
  return TABLES.flatMap(([kind, field, table, name]) => {
    const ids = [field, `not.${field}`]
      .flatMap((key) => (asked.get(key) ?? "").split(","))
      .filter((id) => id && id !== "none");
    return [...new Set(ids)].flatMap((id) => {
      const row = db
        .prepare(
          `SELECT ${name} name, deleted_at IS NOT NULL gone FROM ${table} WHERE id=?`,
        )
        .get(id) as { name: string; gone: number } | undefined;
      return row && !row.gone ? [] : [{ kind, id, name: row?.name ?? null }];
    });
  });
}

const toView = (db: Db, row: Row): View => {
  const { show, query } = JSON.parse(row.config) as {
    show: Show;
    query: SavedQuery;
  };
  return {
    id: row.id,
    name: row.name,
    show,
    query,
    missing: missingFrom(db, query),
  };
};

export function listViews(db: Db, page: Page) {
  const after = afterCursor(decodeCursor(page.cursor, "string"), "name");
  const rows = db
    .prepare(
      `SELECT id, name, filters config FROM saved_views WHERE deleted_at IS NULL${after.sql} ORDER BY name, id LIMIT ?`,
    )
    .all(...after.params, page.limit + 1) as Row[];
  const { items, nextCursor } = takePage(rows, page.limit, (row) => row.name);
  return { items: items.map((row) => toView(db, row)), nextCursor };
}

export function getView(db: Db, id: string): View {
  const row = db
    .prepare(
      "SELECT id, name, filters config FROM saved_views WHERE id=? AND deleted_at IS NULL",
    )
    .get(id) as Row | undefined;
  if (!row) throw new ViewError("id", "That view does not exist.");
  return toView(db, row);
}

const USER: Actor = { actor: "user" };

/** What saving a new view writes. */
export function viewChanges(input: ViewInput, today: string): Creation {
  return {
    entity: "saved_views",
    rowId: randomUUIDv7(),
    create: {
      name: readName(input.name),
      filters: readConfig(input.show, input.query, today),
    },
  };
}

export function createView(
  db: Db,
  input: ViewInput,
  today: string,
  actor = USER,
) {
  const change = viewChanges(input, today);
  const batch = edit(db, actor, [change]);
  return { view: getView(db, change.rowId), batch };
}

export function updateView(
  db: Db,
  id: string,
  input: Partial<ViewInput>,
  today: string,
  actor = USER,
) {
  const old = getView(db, id);
  const changes: Mutation[] = [];
  const set = (field: string, value: string) =>
    changes.push({ entity: "saved_views", rowId: id, field, value });
  if (input.name !== undefined) set("name", readName(input.name));
  if (input.show !== undefined || input.query !== undefined)
    set(
      "filters",
      readConfig(input.show ?? old.show, input.query ?? old.query, today),
    );
  const batch = edit(db, actor, changes);
  return { view: getView(db, id), batch };
}

/** Takes the view off every dashboard too, so that one Undo brings all back. */
export function deleteView(db: Db, id: string, actor = USER) {
  getView(db, id);
  const pinned = db
    .prepare(
      "SELECT id FROM dashboard_widgets WHERE deleted_at IS NULL AND config->>'viewId'=?",
    )
    .pluck()
    .all(id) as string[];
  const value = new Date().toISOString();
  const gone = (entity: string, rowId: string) => ({
    entity,
    rowId,
    field: "deleted_at",
    value,
  });
  return {
    batch: edit(db, actor, [
      ...pinned.map((widget) => gone("dashboard_widgets", widget)),
      gone("saved_views", id),
    ]),
  };
}
