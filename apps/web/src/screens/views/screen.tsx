// Saved views on the server. A view being changed is kept in the address, so
// that a reload or Back loses nothing.
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChartDrawing } from "@/charts/chart";
import { addFilter } from "@/lib/address";
import { api, keys, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { useAccounts, useCategories, useStatus, useTags } from "@/lib/queries";
import { useSettled } from "@/lib/use-settled";
import {
  FilterEditor,
  filterFields,
  type Editing,
} from "../transactions/filters";
import { useArrange, useDashboards } from "../dashboards/data.ts";
import { sizeFor, type Dashboard } from "../dashboards/words.ts";
import { problemOf, refusal, useShown, useViews } from "./data.ts";
import { saveCsv, savePicture } from "./export.ts";
import { Builder, ViewGone, ViewList } from "./view.tsx";
import {
  filtersOf,
  firstDraft,
  fit,
  measureName,
  nameOf,
  searchOf,
  writeQueryFilters,
  type Draft,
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
  const arrange = useArrange();
  const dashboards = useDashboards();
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
  const { answer, shown } = useShown(draft.show, query);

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

  /** What is pinned is the view as it was last saved. */
  function pin(dashboard?: Dashboard) {
    const { id: viewId, name } = saved!;
    const size = sizeFor(saved!);
    if (dashboard) return arrange.pin(dashboard, viewId, size, name);
    void changes.run({
      title: "Pinned to a new dashboard",
      detail: name,
      apply: () => () => {},
      send: () =>
        unwrap(
          api.POST("/api/v1/dashboards", {
            body: { name, widgets: [{ viewId, size }] },
          }),
        ),
    });
  }

  const problem = problemOf(answer.error);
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
        dashboards={dashboards.data ?? []}
        onPin={pin}
        onCsv={() => saveCsv(nameOf(draft), shown!)}
        onPicture={() =>
          void savePicture(nameOf(draft), shown!, handle.current)
        }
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
