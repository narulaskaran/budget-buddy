// The dashboards there are, and changing what is on one, from here and from
// the view builder.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, everyPage, keys, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import type { Dashboard, Size, Widget } from "./words.ts";

export function useDashboards() {
  return useQuery({
    queryKey: keys.dashboards,
    queryFn: ({ signal }) =>
      everyPage((cursor) =>
        unwrap(
          api.GET("/api/v1/dashboards", {
            signal,
            params: { query: { cursor, limit: 100 } },
          }),
        ),
      ),
  });
}

// A widget just pinned is on screen before the server has named it, and may be
// moved before then too.
const PINNED = "pinned ";
const named = new Map<string, string>();
let count = 0;

export function useArrange() {
  const client = useQueryClient();
  const changes = useChanges();

  function run(
    dashboard: Dashboard,
    widgets: Widget[],
    title: string,
    detail: string,
  ) {
    void changes.run({
      title,
      detail,
      apply: () => {
        const before = client.getQueryData<Dashboard[]>(keys.dashboards);
        client.setQueryData<Dashboard[]>(keys.dashboards, (all) =>
          all?.map((d) => (d.id === dashboard.id ? { ...d, widgets } : d)),
        );
        return () => client.setQueryData(keys.dashboards, before);
      },
      send: async () => {
        const { batch, dashboard: saved } = await unwrap(
          api.PATCH("/api/v1/dashboards/{id}", {
            params: { path: { id: dashboard.id } },
            body: {
              widgets: widgets.map(({ id, viewId, size }) => ({
                id: id.startsWith(PINNED) ? named.get(id) : id,
                viewId,
                size,
              })),
            },
          }),
        );
        widgets.forEach(({ id }, i) => {
          if (id.startsWith(PINNED)) named.set(id, saved.widgets[i]!.id);
        });
        return { batch };
      },
    });
  }

  return {
    run,
    pin: (dashboard: Dashboard, viewId: string, size: Size, name: string) =>
      run(
        dashboard,
        [...dashboard.widgets, { id: `${PINNED}${++count}`, viewId, size }],
        `Pinned to ${dashboard.name}`,
        name,
      ),
  };
}

/** Stays the same once the server has named a widget, so its card stays put. */
export function keyOf(id: string): string {
  for (const [pinned, real] of named) if (real === id) return pinned;
  return id;
}
