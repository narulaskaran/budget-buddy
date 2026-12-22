// Dashboards: saved views pinned side by side. A dashboard is written as a
// whole, so that one Undo takes back one drag, however many it moved.
import { randomUUIDv7 } from "node:crypto";
import type { Page } from "./accounts.ts";
import { edit, type Actor, type Mutation } from "./audit.ts";
import { afterCursor, decodeCursor, takePage } from "./cursor.ts";
import { write, type Db } from "./database.ts";
import { ViewError, viewChanges, readName, type ViewInput } from "./views.ts";

/** Narrow to full width. */
export const SIZES = ["small", "medium", "large", "full"] as const;
export type Size = (typeof SIZES)[number];
export type Widget = { id: string; viewId: string; size: Size };
export type WidgetInput = { id?: string; viewId: string; size: string };
export type Dashboard = { id: string; name: string; widgets: Widget[] };

const MOST_WIDGETS = 24;
const USER: Actor = { actor: "user" };

const config = (viewId: string, size: string) =>
  JSON.stringify({ version: 1, viewId, size });

function widgetsOf(db: Db, dashboardIds: string[]) {
  const all = new Map<string, Widget[]>(dashboardIds.map((id) => [id, []]));
  const rows = db
    .prepare(
      `SELECT id, dashboard_id dashboardId, config FROM dashboard_widgets
 WHERE deleted_at IS NULL AND dashboard_id IN (SELECT value FROM json_each(?))
 ORDER BY position, id`,
    )
    .all(JSON.stringify(dashboardIds)) as {
    id: string;
    dashboardId: string;
    config: string;
  }[];
  for (const row of rows) {
    const { viewId, size } = JSON.parse(row.config) as Omit<Widget, "id">;
    all.get(row.dashboardId)!.push({ id: row.id, viewId, size });
  }
  return all;
}

type Row = { id: string; name: string };

export function listDashboards(db: Db, page: Page) {
  // In the order they were made: ids carry their time.
  const after = afterCursor(decodeCursor(page.cursor, "string"), "id");
  const rows = db
    .prepare(
      `SELECT id, name FROM dashboards WHERE deleted_at IS NULL${after.sql} ORDER BY id LIMIT ?`,
    )
    .all(...after.params, page.limit + 1) as Row[];
  const { items, nextCursor } = takePage(rows, page.limit, (row) => row.id);
  const widgets = widgetsOf(
    db,
    items.map((row) => row.id),
  );
  return {
    items: items.map((row) => ({ ...row, widgets: widgets.get(row.id)! })),
    nextCursor,
  };
}

export function getDashboard(db: Db, id: string): Dashboard {
  const row = db
    .prepare(
      "SELECT id, name FROM dashboards WHERE id=? AND deleted_at IS NULL",
    )
    .get(id) as Row | undefined;
  if (!row) throw new ViewError("id", "That dashboard does not exist.");
  return { ...row, widgets: widgetsOf(db, [id]).get(id)! };
}

function checkWidgets(db: Db, widgets: readonly WidgetInput[]) {
  if (widgets.length > MOST_WIDGETS)
    throw new ViewError(
      "widgets",
      `A dashboard holds ${MOST_WIDGETS} views at most.`,
    );
  const known = db.prepare(
    "SELECT 1 FROM saved_views WHERE id=? AND deleted_at IS NULL",
  );
  for (const { viewId, size } of widgets) {
    if (!SIZES.includes(size as Size))
      throw new ViewError("widgets", `Enter a size: ${SIZES.join(", ")}.`);
    if (!known.get(viewId))
      throw new ViewError("widgets", "One of those views does not exist.");
  }
}

const gone = (entity: string, rowId: string): Mutation => ({
  entity,
  rowId,
  field: "deleted_at",
  value: new Date().toISOString(),
});

const added = (
  dashboardId: string,
  position: number,
  viewId: string,
  size: string,
): Mutation => ({
  entity: "dashboard_widgets",
  rowId: randomUUIDv7(),
  create: {
    dashboard_id: dashboardId,
    position,
    config: config(viewId, size),
  },
});

export function createDashboard(
  db: Db,
  input: { name: string; widgets?: WidgetInput[] },
  actor = USER,
) {
  const id = randomUUIDv7();
  const { widgets = [] } = input;
  const name = readName(input.name);
  checkWidgets(db, widgets);
  const batch = edit(db, actor, [
    { entity: "dashboards", rowId: id, create: { name } },
    ...widgets.map((w, i) => added(id, i, w.viewId, w.size)),
  ]);
  return { dashboard: getDashboard(db, id), batch };
}

/** `widgets` is the whole arrangement: one that is left out is taken off. */
export function updateDashboard(
  db: Db,
  id: string,
  input: { name?: string; widgets?: WidgetInput[] },
  actor = USER,
) {
  const old = getDashboard(db, id);
  const changes: Mutation[] = [];
  if (input.name !== undefined)
    changes.push({
      entity: "dashboards",
      rowId: id,
      field: "name",
      value: readName(input.name),
    });
  if (input.widgets) {
    const { widgets } = input;
    checkWidgets(db, widgets);
    const before = new Map(old.widgets.map((w) => [w.id, w]));
    const kept = new Set<string>();
    widgets.forEach((widget, position) => {
      if (widget.id === undefined) {
        changes.push(added(id, position, widget.viewId, widget.size));
        return;
      }
      if (!before.has(widget.id) || kept.has(widget.id))
        throw new ViewError(
          "widgets",
          "One of those is no longer on this dashboard.",
        );
      kept.add(widget.id);
      const set = (field: string, value: string | number) =>
        changes.push({
          entity: "dashboard_widgets",
          rowId: widget.id!,
          field,
          value,
        });
      set("position", position);
      set("config", config(widget.viewId, widget.size));
    });
    for (const widget of old.widgets)
      if (!kept.has(widget.id))
        changes.push(gone("dashboard_widgets", widget.id));
  }
  const batch = edit(db, actor, changes);
  return { dashboard: getDashboard(db, id), batch };
}

export function deleteDashboard(db: Db, id: string, actor = USER) {
  const { widgets } = getDashboard(db, id);
  return {
    batch: edit(db, actor, [
      ...widgets.map((w) => gone("dashboard_widgets", w.id)),
      gone("dashboards", id),
    ]),
  };
}

/**
 * Saves a view and pins it at the end of a dashboard, as one batch. Without a
 * dashboard it makes one of that name.
 */
export function pinNewView(
  db: Db,
  input: ViewInput & {
    size: string;
    dashboard: { id: string } | { name: string };
  },
  today: string,
  actor = USER,
) {
  return write(db, () => {
    const view = viewChanges(input, today);
    if (!SIZES.includes(input.size as Size))
      throw new ViewError("size", `Enter a size: ${SIZES.join(", ")}.`);
    const { dashboard: to } = input;
    const old = "id" in to ? getDashboard(db, to.id) : undefined;
    const pinned = old?.widgets.some(({ viewId }) => {
      const stored = db
        .prepare("SELECT name, filters FROM saved_views WHERE id=?")
        .get(viewId) as { name: string; filters: string };
      return (
        stored.name === view.create.name &&
        stored.filters === view.create.filters
      );
    });
    if (old && pinned) return { dashboard: old, batch: null };
    if (old && old.widgets.length >= MOST_WIDGETS)
      throw new ViewError(
        "widgets",
        `That dashboard is full: it holds ${MOST_WIDGETS} views.`,
      );
    const id = old?.id ?? randomUUIDv7();
    const last = db
      .prepare(
        "SELECT coalesce(max(position),-1) FROM dashboard_widgets WHERE dashboard_id=? AND deleted_at IS NULL",
      )
      .pluck()
      .get(id) as number;
    const batch = edit(db, actor, [
      view,
      ...("name" in to
        ? [
            {
              entity: "dashboards",
              rowId: id,
              create: { name: readName(to.name) },
            },
          ]
        : []),
      added(id, last + 1, view.rowId, input.size),
    ]);
    return { dashboard: getDashboard(db, id), batch };
  });
}

// ---- The starter

const thisMonth = { last: 1, unit: "month", until: "today" } as const;
const YEAR = { last: 12, unit: "month", until: "today" } as const;
const STARTER: (ViewInput & { size: Size })[] = [
  {
    name: "Spent this month",
    show: "figure",
    size: "small",
    query: {
      measure: "spending",
      range: thisMonth,
      compare: "previous-period",
    },
  },
  {
    name: "A usual month",
    show: "figure",
    size: "small",
    query: {
      measure: "average",
      range: { last: 6, unit: "month", until: "last" },
    },
  },
  {
    name: "Kept this year",
    show: "figure",
    size: "small",
    query: {
      measure: "net",
      range: { last: 1, unit: "year", until: "today" },
    },
  },
  {
    name: "Spending by month",
    show: "bars",
    size: "large",
    query: {
      measure: "spending",
      range: YEAR,
      groupBy: ["month", "group"],
      limit: 5,
    },
  },
  {
    name: "Where this month went",
    show: "bars",
    size: "small",
    query: {
      measure: "spending",
      range: thisMonth,
      groupBy: ["category"],
      limit: 8,
    },
  },
  {
    name: "Biggest merchants this year",
    show: "table",
    size: "medium",
    query: {
      measure: "spending",
      range: { last: 1, unit: "year", until: "today" },
      groupBy: ["merchant"],
      limit: 7,
    },
  },
  {
    name: "Last three months against the three before",
    show: "bars",
    size: "medium",
    query: {
      measure: "spending",
      range: { last: 3, unit: "month", until: "last" },
      groupBy: ["category"],
      compare: "previous-period",
      limit: 9,
    },
  },
];

/** A dashboard to start from, with views of its own that can be changed. */
export function createStarter(db: Db, today: string, actor = USER) {
  const id = randomUUIDv7();
  const views = STARTER.map((view) => viewChanges(view, today));
  const batch = edit(db, actor, [
    ...views,
    { entity: "dashboards", rowId: id, create: { name: "At a glance" } },
    ...views.map((view, i) => added(id, i, view.rowId, STARTER[i]!.size)),
  ]);
  return { dashboard: getDashboard(db, id), batch };
}
