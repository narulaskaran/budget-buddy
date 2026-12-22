// Saved views on the server. A view being changed is kept in the address, so
// that a reload or Back loses nothing.
import type { Show } from "@budget-buddy/domain";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChartDrawing } from "@/charts/chart";
import { rangeLabel } from "@/components/date-range";
import { notify } from "@/components/ui/toast";
import { addFilter } from "@/lib/address";
import { api, keys, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { download } from "@/lib/download";
import { useAccounts, useCategories, useStatus, useTags } from "@/lib/queries";
import { useSettled } from "@/lib/use-settled";
import {
  FilterEditor,
  filterFields,
  type Editing,
} from "../transactions/filters";
import { refusal, useAnswer, useViews } from "./data.ts";
import { legendOf } from "./view-chart.tsx";
import { Builder, ViewGone, ViewList } from "./view.tsx";
import {
  describe,
  dimensionName,
  fileName,
  filtersOf,
  firstDraft,
  fit,
  formatValue,
  linesOf,
  measureName,
  nameOf,
  searchOf,
  toCsv,
  writeQueryFilters,
  type Draft,
  type Result,
  type SavedQuery,
  type SavedView,
} from "./words.ts";

export function ViewsScreen() {
  const views = useViews();
  return (
    <ViewList
      status={
        views.data
          ? views.data.length
            ? "ready"
            : "empty"
          : views.isError
            ? "failed"
            : "loading"
      }
      retry={() => void views.refetch()}
      views={views.data ?? []}
    />
  );
}

/** A draft from the address, if it is one. */
function readDraft(text: unknown, today: string): Draft | undefined {
  try {
    const draft = JSON.parse(String(text)) as Draft;
    if (!draft.query.range || !measureName(draft.query.measure))
      return undefined;
    return fit(
      { name: String(draft.name ?? ""), show: draft.show, query: draft.query },
      today,
    );
  } catch {
    return undefined;
  }
}

export default function ViewScreen() {
  const { viewId } = useParams({ strict: false }) as { viewId: string };
  const status = useStatus();
  const views = useViews();
  const saved = views.data?.find((view) => view.id === viewId);
  const today = status.data?.today;
  if (views.data && viewId !== "new" && !saved) return <ViewGone />;
  if (!today || !views.data) {
    const failed = status.isError || views.isError;
    return (
      <ViewList
        status={failed ? "failed" : "loading"}
        retry={() => {
          void status.refetch();
          void views.refetch();
        }}
        views={[]}
      />
    );
  }
  return <Editor key={viewId} saved={saved} today={today} />;
}

function Editor({ saved, today }: { saved?: SavedView; today: string }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const changes = useChanges();
  const search = useSearch({ strict: false }) as { draft?: string };
  const categories = useCategories();
  const accounts = useAccounts();
  const tags = useTags();

  const kept = useMemo(() => saved && fit(saved, today), [saved, today]);
  const [draft, setDraft] = useState<Draft>(
    () => readDraft(search.draft, today) ?? kept ?? fit(firstDraft, today),
  );
  const text = JSON.stringify(draft);
  const keptText = kept && JSON.stringify(kept);
  const unchanged = text === keptText;

  // Undo, or a change made elsewhere, shows here unless something is unsaved.
  const base = useRef(keptText);
  useEffect(() => {
    if (kept && base.current !== keptText && base.current === text)
      setDraft(kept);
    base.current = keptText;
  }, [kept, keptText, text]);

  const settled = useSettled(text, 400);
  const inAddress = useRef(search.draft);
  useEffect(() => {
    const next = settled === base.current ? undefined : settled;
    if (next === inAddress.current) return;
    // A new view left as it starts needs no address of its own.
    if (!inAddress.current && !kept && settled === firstText.current) return;
    inAddress.current = next;
    void navigate({
      to: ".",
      search: (next ? { draft: next } : {}) as never,
      replace: true,
      resetScroll: false,
    });
  }, [settled, kept, navigate]);
  const firstText = useRef(text);

  // Typing asks once it pauses; a choice asks at once.
  const words = searchOf(draft.query);
  const settledWords = useSettled(words, 250);
  const query = useMemo<SavedQuery>(
    () =>
      words === settledWords
        ? draft.query
        : {
            ...draft.query,
            filters: writeQueryFilters(filtersOf(draft.query), settledWords),
          },
    [draft.query, words, settledWords],
  );
  const answer = useAnswer(query);
  // An old answer is drawn the way it was asked, never the new way.
  const last = useRef<{ show: Show; query: SavedQuery; result: Result }>(
    undefined,
  );
  if (answer.data && !answer.isPlaceholderData)
    last.current = { show: draft.show, query, result: answer.data };
  const shown = last.current;

  const handle = useRef<ChartDrawing | null>(null);
  const [editing, setEditing] = useState<Editing>();
  const [busy, setBusy] = useState(false);

  /** Shows a change to the list at once; returns how to take it back. */
  const patch = (next: (all: SavedView[]) => SavedView[]) => () => {
    const before = client.getQueryData<SavedView[]>(keys.views);
    client.setQueryData<SavedView[]>(keys.views, (all) => all && next(all));
    return () => client.setQueryData(keys.views, before);
  };

  async function create(input: Draft, title: string) {
    setBusy(true);
    let made: SavedView | undefined;
    await changes.run({
      title,
      detail: input.name,
      apply: () => () => {},
      send: async () => {
        const { view, batch } = await unwrap(
          api.POST("/api/v1/views", { body: input }),
        );
        made = view;
        client.setQueryData<SavedView[]>(
          keys.views,
          (all) => all && [...all, view],
        );
        return { batch };
      },
    });
    setBusy(false);
    if (made)
      void navigate({ to: "/views/$viewId", params: { viewId: made.id } });
  }

  function save() {
    const input = { ...draft, name: nameOf(draft).slice(0, 80) };
    if (!saved) return void create(input, "View saved");
    setDraft(input);
    base.current = JSON.stringify(input);
    void changes.run({
      title: "View changed",
      detail: input.name,
      apply: patch((all) =>
        all.map((view) =>
          view.id === saved.id ? { ...view, ...input } : view,
        ),
      ),
      send: () =>
        unwrap(
          api.PATCH("/api/v1/views/{id}", {
            params: { path: { id: saved.id } },
            body: input,
          }),
        ),
    });
  }

  function remove() {
    void changes.run({
      title: "View deleted",
      detail: saved!.name,
      apply: patch((all) => all.filter((view) => view.id !== saved!.id)),
      send: () =>
        unwrap(
          api.DELETE("/api/v1/views/{id}", {
            params: { path: { id: saved!.id } },
          }),
        ),
    });
    void navigate({ to: "/views" });
  }

  const file = () => fileName(nameOf(draft), shown!.result.range);

  async function picture() {
    const { result, show, query } = shown!;
    const format = formatValue(result.measure);
    try {
      const { drawPicture } = await import("./picture.ts");
      const blob = await drawPicture({
        title: nameOf(draft),
        about: describe({ query }),
        range: rangeLabel(result.range),
        total: format(result.total),
        totalLabel: measureName(result.measure),
        legend: legendOf(show, result),
        drawing: handle.current
          ? {
              option: handle.current,
              height:
                show === "donut"
                  ? 260
                  : show === "bars" && result.groupBy.every((d) => !isTime(d))
                    ? Math.max(120, result.groups.length * 40)
                    : 360,
              round: show === "donut",
            }
          : undefined,
        table:
          show === "table"
            ? {
                columns: [
                  result.groupBy.map(dimensionName).join(", "),
                  measureName(result.measure),
                  ...(result.previousRange ? ["Before"] : []),
                ],
                rows: linesOf(result, show).map((line) => ({
                  cells: [
                    line.keys.length > 1
                      ? `    ${line.labels[1]}`
                      : line.labels[0]!,
                    format(line.value),
                    ...(result.previousRange
                      ? [format(line.previous ?? 0)]
                      : []),
                  ],
                  strong: result.groupBy.length > 1 && line.keys.length === 1,
                })),
              }
            : undefined,
      });
      download(`${file()}.png`, blob);
    } catch {
      notify(
        "Couldn’t make that picture",
        undefined,
        "The CSV has the same figures.",
      );
    }
  }

  const problem = answer.isError
    ? (refusal(answer.error) ??
      "Your data is fine. Check your connection and try again.")
    : undefined;
  const names = new Map(saved?.missing.map((m) => [m.id, m.name]));
  const fields = filterFields({
    categories: categories.data?.categories ?? [],
    groups: categories.data?.groups ?? [],
    accounts: accounts.data ?? [],
    tags: tags.data ?? [],
    today,
    edit: setEditing,
  })
    // The view has dates of its own.
    .filter((f) => f.field !== "dates")
    .map((f) => ({
      ...f,
      options: f.options.filter((o) => o.id !== "budgetDate"),
      describe: (value: string) => {
        const name = names.get(value);
        return name ? `${name} (removed)` : f.describe?.(value);
      },
    }));
  const change = (next: Draft) => setDraft(next);
  return (
    <>
      <Builder
        draft={draft}
        onChange={change}
        today={today}
        fields={fields}
        result={shown?.result}
        answered={
          shown && !answer.isPlaceholderData
            ? { show: draft.show, query }
            : shown
        }
        waiting={answer.isFetching && answer.isPlaceholderData}
        problem={problem}
        onRetry={
          refusal(answer.error) ? undefined : () => void answer.refetch()
        }
        missing={saved?.missing ?? []}
        saved={!!saved}
        unchanged={unchanged}
        busy={busy}
        onSave={save}
        onCopy={() =>
          void create(
            { ...draft, name: `${nameOf(draft).slice(0, 75)} copy` },
            "Copy made",
          )
        }
        onDelete={remove}
        onCsv={() =>
          download(
            `${file()}.csv`,
            new Blob([toCsv(shown!.result, shown!.show)], {
              type: "text/csv;charset=utf-8",
            }),
          )
        }
        onPicture={() => void picture()}
        handle={handle}
      />
      {editing && (
        <FilterEditor
          editing={editing}
          onClose={() => setEditing(undefined)}
          onApply={(filter, replacing) =>
            change({
              ...draft,
              query: {
                ...draft.query,
                filters:
                  writeQueryFilters(
                    addFilter(filtersOf(draft.query), filter, replacing),
                    words,
                  ) || undefined,
              },
            })
          }
        />
      )}
    </>
  );
}

const isTime = (d: string) => ["day", "week", "month", "year"].includes(d);
