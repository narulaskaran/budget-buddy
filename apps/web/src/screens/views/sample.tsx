import { useState } from "react";
import { notify } from "@/components/ui/toast";
import { TODAY } from "@/sample/data";
import { state, type Demo } from "../demo";
import { Builder, ViewList } from "./view";
import { describe, type Draft, type Result } from "./words";

const named = [
  ["Rent and everything else the house needs", 210000],
  ["Groceries", 61240],
  ["Restaurants", 38815],
  ["Transit", 9600],
] as const;

export default function Sample(d: Demo) {
  const { status, retry } = state(d);
  const awkward = d.example === "awkward";
  const [draft, setDraft] = useState<Draft>({
    name: awkward
      ? "Everything the two of us spent on the house and the car, side by side"
      : "Where it went",
    show: "bars",
    query: {
      measure: "spending",
      range: { from: "2026-02-01", to: "2026-02-28" },
      groupBy: ["category"],
      limit: 10,
      ...(awkward && { compare: "previous-period" as const }),
    },
  });
  if (status === "empty")
    return <ViewList status="empty" retry={retry} views={[]} />;
  const grow = awkward ? 1000 : 1;
  const groups = named.map(([label, value]) => ({
    key: label,
    label,
    value: value * grow,
    ...(awkward && { previous: value * 900 }),
  }));
  const total = groups.reduce((sum, g) => sum + g.value, 0);
  const result: Result = {
    kind: "query",
    measure: "spending",
    date: "budget",
    range: { from: "2026-02-01", to: "2026-02-28" },
    groupBy: ["category"],
    total,
    groups,
    rowsCountTwice: false,
    foreignCount: awkward ? 2 : 0,
    ...(awkward && {
      previousRange: { from: "2026-01-01", to: "2026-01-31" },
      previousTotal: (total * 9) / 10,
    }),
  };
  const say = (title: string) => () => notify(title);
  return (
    <Builder
      draft={draft}
      onChange={setDraft}
      today={TODAY}
      fields={[]}
      result={status === "ready" ? result : undefined}
      // The sample's answer is always the same; only the asking changes.
      answered={{
        show: draft.show === "table" ? "table" : "bars",
        query: draft.query,
      }}
      waiting={status === "loading"}
      problem={
        status === "failed"
          ? "Your data is fine. Check your connection and try again."
          : undefined
      }
      onRetry={retry}
      missing={
        awkward ? [{ kind: "category", id: "gone", name: "Pet care" }] : []
      }
      saved
      unchanged={false}
      busy={false}
      onSave={say(`Saved ${describe(draft)}`)}
      onCopy={say("Copy made")}
      onDelete={say("View deleted")}
      dashboards={[]}
      onPin={say("Pinned")}
      onCsv={say("This would be a CSV")}
      onPicture={say("This would be a picture")}
    />
  );
}
