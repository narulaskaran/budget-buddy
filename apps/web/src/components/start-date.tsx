// The start date in Settings: everything dated before it is hidden, and comes
// back when it is cleared.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { StartDate } from "@budget-buddy/api-client";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { Panel, Section } from "@/components/ui/panel";
import { api, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { fullDate } from "@/lib/date";

const key = ["start-date"];

export function StartDateView({
  start,
  busy = false,
  onSet,
}: {
  start: StartDate;
  busy?: boolean;
  onSet: (date: string | null) => void;
}) {
  const [text, setText] = useState(start.date ?? "");
  const { date, firstDate, hidden } = start;
  return (
    <Panel className="p-4 md:p-6" data-slot="start-date">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (text && text !== date && !busy) onSet(text);
        }}
      >
        <p>
          Transactions before this date are hidden and don’t count in totals,
          budgets, reports or To Review. Nothing is deleted: clear the date and
          they come back.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <TextField
            label="Start on"
            type="date"
            value={text}
            max={new Date().toLocaleDateString("en-CA")}
            onChange={(event) => setText(event.target.value)}
          />
          <Button
            type="submit"
            variant="primary"
            disabled={!text || text === date || busy}
          >
            Save
          </Button>
          {date && (
            <Button disabled={busy} onClick={() => onSet(null)}>
              Clear
            </Button>
          )}
        </div>
        <p className="text-small text-ink-3">
          {date
            ? hidden === 0
              ? "Nothing is dated before it."
              : `${hidden.toLocaleString("en-US")} older transaction${hidden === 1 ? " is" : "s are"} hidden. Account balances, bills and what Budget Buddy has learned still use them.`
            : firstDate
              ? `Everything shows, from ${fullDate(firstDate)}.`
              : "Everything shows."}
        </p>
      </form>
    </Panel>
  );
}

export function StartDateSection() {
  const client = useQueryClient();
  const changes = useChanges();
  const { data } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => unwrap(api.GET("/api/v1/start-date", { signal })),
  });
  if (!data) return null;
  const set = (date: string | null) =>
    void changes.run({
      title: date ? `Starts ${fullDate(date)}` : "Everything shows again",
      apply: () => {
        const before = client.getQueryData<StartDate>(key);
        client.setQueryData<StartDate>(key, (now) => now && { ...now, date });
        return () => client.setQueryData(key, before);
      },
      send: () => unwrap(api.PATCH("/api/v1/start-date", { body: { date } })),
    });
  return (
    <Section title="Start date" aside="Leave old history out.">
      <StartDateView
        // A date changed elsewhere, or undone, is what the field then says.
        key={data.date}
        start={data}
        busy={changes.pending}
        onSet={set}
      />
    </Section>
  );
}
