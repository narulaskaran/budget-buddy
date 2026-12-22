// Dashboards on the server. An arrangement is sent whole, so that one Undo
// takes back one move; the dates that stand in for every view's own are in the
// address.
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import type { Address } from "@/lib/address";
import { api, keys, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { useStatus } from "@/lib/queries";
import type { RangeInput } from "@/lib/range";
import {
  problemOf,
  refusal,
  useShown,
  useViews,
  viewsQuery,
} from "../views/data.ts";
import { saveCsv, savePicture } from "../views/export.ts";
import { useArrange, useDashboards } from "./data.ts";
import { DashboardView, WidgetCard, type CardProps } from "./view.tsx";
import {
  questionOf,
  readDates,
  sizeFor,
  writeDates,
  type Dashboard,
} from "./words.ts";

function Card({
  dates,
  today,
  ...p
}: Pick<CardProps, "view" | "size" | "handle" | "onSize" | "onRemove"> & {
  dates: RangeInput | undefined;
  today: string;
}) {
  const { show, query } = questionOf(p.view, dates, today);
  const { answer, shown } = useShown(show, query);
  return (
    <WidgetCard
      {...p}
      shown={shown}
      waiting={answer.isPending || answer.isPlaceholderData}
      problem={problemOf(answer.error)}
      onRetry={refusal(answer.error) ? undefined : () => void answer.refetch()}
      onCsv={() => saveCsv(p.view.name, shown!)}
      onPicture={(drawing) => void savePicture(p.view.name, shown!, drawing)}
    />
  );
}

export default function DashboardsScreen() {
  const { dashboardId } = useParams({ strict: false }) as {
    dashboardId?: string;
  };
  const search = useSearch({ strict: false }) as Address;
  const navigate = useNavigate();
  const client = useQueryClient();
  const changes = useChanges();
  const arrange = useArrange();
  const status = useStatus();
  const views = useViews();
  const list = useDashboards();
  const today = status.data?.today;
  const dates = readDates(search);
  const current = dashboardId
    ? list.data?.find((d) => d.id === dashboardId)
    : list.data?.[0];

  const go = (id?: string) =>
    void navigate(
      id
        ? { to: "/dashboards/$dashboardId", params: { dashboardId: id } }
        : { to: "/dashboards" },
    );
  /** Shows a change to the list at once; returns how to take it back. */
  const patch = (next: (all: Dashboard[]) => Dashboard[]) => () => {
    const before = client.getQueryData<Dashboard[]>(keys.dashboards);
    client.setQueryData<Dashboard[]>(
      keys.dashboards,
      (all) => all && next(all),
    );
    return () => client.setQueryData(keys.dashboards, before);
  };

  async function make(
    body: { name: string } | { starter: true },
    title: string,
  ) {
    let made: Dashboard | undefined;
    await changes.run({
      title,
      detail: "name" in body ? body.name : undefined,
      apply: () => () => {},
      send: async () => {
        const { dashboard, batch } = await unwrap(
          api.POST("/api/v1/dashboards", { body }),
        );
        // The starter brings views of its own.
        if ("starter" in body) await client.fetchQuery(viewsQuery);
        made = dashboard;
        patch((all) => [...all, dashboard])();
        return { batch };
      },
    });
    if (made) go(made.id);
  }

  const ready = !!today && !!views.data && !!list.data;
  const failed = status.isError || views.isError || list.isError;
  return (
    <DashboardView
      status={
        ready
          ? list.data.length
            ? "ready"
            : "empty"
          : failed
            ? "failed"
            : "loading"
      }
      retry={() => {
        for (const query of [status, views, list])
          if (query.isError) void query.refetch();
      }}
      dashboards={list.data ?? []}
      current={ready ? current : undefined}
      views={views.data ?? []}
      dates={dates}
      today={today ?? ""}
      onDates={(next) =>
        void navigate({
          to: ".",
          search: writeDates(next) as never,
          replace: true,
          resetScroll: false,
        })
      }
      onStarter={() =>
        void make({ starter: true }, "Ready-made dashboard added")
      }
      onNew={(name) => void make({ name }, "Dashboard made")}
      onRename={(name) =>
        void changes.run({
          title: "Dashboard renamed",
          detail: name,
          apply: patch((all) =>
            all.map((d) => (d.id === current!.id ? { ...d, name } : d)),
          ),
          send: () =>
            unwrap(
              api.PATCH("/api/v1/dashboards/{id}", {
                params: { path: { id: current!.id } },
                body: { name },
              }),
            ),
        })
      }
      onDelete={() => {
        const { id, name } = current!;
        void changes.run({
          title: "Dashboard deleted",
          detail: `${name}. Its views are kept.`,
          apply: patch((all) => all.filter((d) => d.id !== id)),
          send: () =>
            unwrap(
              api.DELETE("/api/v1/dashboards/{id}", {
                params: { path: { id } },
              }),
            ),
        });
        go();
      }}
      onPin={(view) => arrange.pin(current!, view.id, sizeFor(view), view.name)}
      onArrange={(widgets, title, detail) =>
        arrange.run(current!, widgets, title, detail)
      }
      card={(p) => <Card {...p} dates={dates} today={today!} />}
    />
  );
}
