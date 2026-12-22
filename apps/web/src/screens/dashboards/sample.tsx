import { useState } from "react";
import { notify } from "@/components/ui/toast";
import type { RangeInput } from "@/lib/range";
import { TODAY } from "@/sample/data";
import { state, type Demo } from "../demo";
import type { Result, SavedView } from "../views/words";
import { DashboardView, WidgetCard } from "./view";
import type { Dashboard } from "./words";

const range = { from: "2026-02-01", to: "2026-02-28" };
const view = (
  id: string,
  name: string,
  show: SavedView["show"],
  groupBy?: ["category"],
): SavedView => ({
  id,
  name,
  show,
  query: { measure: "spending", range, ...(groupBy && { groupBy, limit: 5 }) },
  missing: [],
});

export default function Sample(d: Demo) {
  const { status, retry } = state(d);
  const awkward = d.example === "awkward";
  const views = [
    view("total", "Spent in February", "figure"),
    view(
      "bars",
      awkward
        ? "Everything the two of us spent on the house and the car, side by side"
        : "Where it went",
      "bars",
      ["category"],
    ),
    view("table", "The same, in figures", "table", ["category"]),
    view("broken", "One that has no answer", "bars", ["category"]),
  ];
  const [dates, setDates] = useState<RangeInput>();
  const [dashboard, setDashboard] = useState<Dashboard>({
    id: "home",
    name: "At a glance",
    widgets: [
      { id: "1", viewId: "total", size: "small" },
      { id: "2", viewId: "bars", size: "large" },
      { id: "3", viewId: "table", size: "medium" },
      ...(awkward
        ? [{ id: "4", viewId: "broken", size: "medium" as const }]
        : []),
    ],
  });
  const groups = (
    [
      ["Rent and everything else the house needs", 210000],
      ["Groceries", 61240],
      ["Restaurants", 38815],
      ["Transit", 9600],
    ] as const
  ).map(([label, value]) => ({
    key: label,
    label,
    value: value * (awkward ? 1000 : 1),
  }));
  const answer = ({ query }: SavedView): Result => ({
    kind: "query",
    measure: "spending",
    date: "budget",
    range,
    groupBy: query.groupBy ?? [],
    total: groups.reduce((sum, g) => sum + g.value, 0),
    groups: query.groupBy ? groups : [],
    rowsCountTwice: false,
    foreignCount: 0,
  });
  const say = (title: string) => () => notify(title);
  return (
    <DashboardView
      status={status}
      retry={retry}
      dashboards={
        awkward
          ? [
              dashboard,
              { id: "b", name: "The house, the car and the cat", widgets: [] },
              { id: "c", name: "Taxes", widgets: [] },
            ]
          : [dashboard]
      }
      current={status === "ready" ? dashboard : undefined}
      views={views}
      dates={dates}
      today={TODAY}
      onDates={setDates}
      onStarter={say("Ready-made dashboard added")}
      onNew={say("Dashboard made")}
      onRename={(name) => setDashboard({ ...dashboard, name })}
      onDelete={say("Dashboard deleted")}
      onPin={say("Pinned")}
      onArrange={(widgets) => setDashboard({ ...dashboard, widgets })}
      card={(p) => (
        <WidgetCard
          {...p}
          shown={
            p.view.id === "broken"
              ? undefined
              : {
                  show: p.view.show,
                  query: p.view.query,
                  result: answer(p.view),
                }
          }
          problem={
            p.view.id === "broken"
              ? "Your data is fine. Check your connection and try again."
              : undefined
          }
          onRetry={say("This would try again")}
          onCsv={say("This would be a CSV")}
          onPicture={say("This would be a picture")}
        />
      )}
    />
  );
}
