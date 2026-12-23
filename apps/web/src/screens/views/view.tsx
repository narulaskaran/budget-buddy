// The list of saved views, and the builder: the answer on the left, what is
// asked on the right, and on a phone the answer stays in sight above it.
import { Link } from "@tanstack/react-router";
import { useRef, type ReactNode } from "react";
import type { Dashboard } from "@budget-buddy/api-client";
import { showsFor, type Show } from "@budget-buddy/domain";
import type { ChartHandle } from "@/charts/chart";
import { DateRangePicker, rangeLabel } from "@/components/date-range";
import {
  FilterBar,
  type Filter,
  type FilterField,
} from "@/components/filter-bar";
import { MoreIcon, PlusIcon } from "@/components/icons";
import { Tag } from "@/components/tag";
import { Button, buttonClass, IconButton } from "@/components/ui/button";
import { Select, Switch, TextField } from "@/components/ui/field";
import { Menu, MenuItem, SubMenu } from "@/components/ui/menu";
import { Panel, Rows, Section } from "@/components/ui/panel";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { resolveRange } from "@/lib/range";
import { cn } from "@/lib/utils";
import { DashboardsArt } from "@/shell/art";
import { PageHeader } from "@/shell/page-header";
import { Content, list, meta, type Status } from "../shared";
import { Change, Value, ViewChart } from "./view-chart.tsx";
import {
  canCompareYear,
  describe,
  dimensionName,
  dimensionsFor,
  EXAMPLES,
  filtersOf,
  fit,
  limitsFor,
  measureName,
  MEASURES,
  nameOf,
  rowsBehind,
  searchOf,
  SHOW_NAMES,
  writeQueryFilters,
  type Dimension,
  type Draft,
  type Result,
  type SavedQuery,
  type SavedView,
} from "./words.ts";

export const draftSearch = (draft: Draft) => ({ draft: JSON.stringify(draft) });

export function ViewList({
  status,
  retry,
  views,
}: Status & { views: SavedView[] }) {
  const newView = (
    <Link
      to="/views/$viewId"
      params={{ viewId: "new" }}
      className={buttonClass({ variant: "primary" })}
    >
      <PlusIcon width="18" height="18" />
      New view
    </Link>
  );
  const examples = (
    <ul className={cn(list, "border-t border-line text-left")}>
      {EXAMPLES.map((example) => (
        <li key={example.name} className="relative py-3">
          <Link
            to="/views/$viewId"
            params={{ viewId: "new" }}
            search={draftSearch(example)}
            className="font-medium before:absolute before:inset-0 hover:underline"
          >
            {example.name}
          </Link>
          <p className={meta}>{describe(example)}</p>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <PageHeader
        title="Saved views"
        aside="Questions you keep asking your money."
        actions={status === "ready" && newView}
      />
      {status === "empty" ? (
        <Panel>
          <EmptyState
            art={<DashboardsArt />}
            title="Ask once, keep the answer"
            actions={newView}
          >
            A view is a question, such as dining by month, saved as a chart or a
            table. Start from nothing, or from one of these.
          </EmptyState>
          {examples}
        </Panel>
      ) : (
        <Content status={status} retry={retry} empty="">
          <Rows>
            <ul className="divide-y divide-line border-b border-line">
              {views.map((view) => (
                <li
                  key={view.id}
                  data-view={view.id}
                  className="relative flex items-center justify-between gap-4 py-3"
                >
                  <div className="min-w-0">
                    <Link
                      to="/views/$viewId"
                      params={{ viewId: view.id }}
                      className="font-medium break-words before:absolute before:inset-0 hover:underline"
                    >
                      {view.name}
                    </Link>
                    <p className={meta}>{describe(view)}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1">
                    {view.missing.length > 0 && (
                      <Tag tone="warn">Something’s missing</Tag>
                    )}
                    <Tag tone="neutral">{SHOW_NAMES[view.show]}</Tag>
                  </div>
                </li>
              ))}
            </ul>
          </Rows>
        </Content>
      )}
    </>
  );
}

const KINDS = {
  category: "The category",
  group: "The group",
  account: "The account",
  tag: "The tag",
} as const;

/** What a view asks for that is gone, by name where the name is known. */
export function missingText(missing: SavedView["missing"]): string {
  return missing
    .map(({ kind, name }) =>
      name
        ? `${KINDS[kind]} “${name}” was removed.`
        : `${KINDS[kind]} this view was made with was removed.`,
    )
    .join(" ");
}

function Notes({
  result,
  missing,
}: {
  result: Result | undefined;
  missing: SavedView["missing"];
}) {
  const notes: string[] = [];
  if (missing.length)
    notes.push(`${missingText(missing)} Its filter still applies.`);
  if (result?.rowsCountTwice)
    notes.push(
      "A transaction with two tags is in both, so the parts can pass the total.",
    );
  if (result?.foreignCount)
    notes.push(
      result.foreignCount === 1
        ? "One transaction in another currency isn’t counted."
        : `${result.foreignCount.toLocaleString("en-US")} transactions in other currencies aren’t counted.`,
    );
  if (!notes.length) return null;
  return (
    <ul data-slot="notes" className="grid gap-1 text-small text-ink-2">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  );
}

/** The total, what it is and what it is made of. */
export function Total({
  result,
  query,
  size = "large",
}: {
  result: Result;
  query: SavedQuery;
  size?: "figure" | "large" | "headline";
}) {
  const behind = rowsBehind(result, query);
  return (
    <div data-slot="total">
      <p className="text-small font-medium text-ink-2">
        {measureName(result.measure)}
        <span className="text-ink-3">
          , <span className="inline-block">{rangeLabel(result.range)}</span>
        </span>
      </p>
      <div className="mt-1.5 flex flex-wrap items-baseline gap-x-4">
        <Value measure={result.measure} value={result.total} size={size} />
        {behind && (
          <Link
            to="/transactions"
            search={behind}
            className="text-small text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink"
          >
            See transactions
          </Link>
        )}
      </div>
      <Change result={result} />
    </div>
  );
}

export interface BuilderProps {
  draft: Draft;
  onChange: (draft: Draft) => void;
  today: string;
  fields: FilterField[];
  /** The answer to the draft, or to the one before while it is worked out. */
  result?: Result;
  /** The question `result` answers. */
  answered?: { show: Show; query: SavedQuery };
  waiting?: boolean;
  /** Why there is no answer. */
  problem?: string;
  onRetry?: () => void;
  missing: SavedView["missing"];
  saved: boolean;
  unchanged: boolean;
  busy: boolean;
  onSave: () => void;
  onCopy: () => void;
  onDelete: () => void;
  dashboards: Dashboard[];
  /** To a new dashboard, when none is given. */
  onPin: (dashboard?: Dashboard) => void;
  onCsv: () => void;
  onPicture: () => void;
  handle?: ChartHandle;
}

const NOTHING = "nothing";
const groupOptions = (dimensions: Dimension[], none: string) => [
  { value: NOTHING, label: none },
  ...dimensions.map((d) => ({ value: d as string, label: dimensionName(d) })),
];

function Controls(p: BuilderProps) {
  const { draft, today } = p;
  const { query } = draft;
  const range = resolveRange(query.range, today);
  const [first, second] = query.groupBy ?? [];
  const ask = (change: Partial<SavedQuery>) =>
    p.onChange(fit({ ...draft, query: { ...query, ...change } }, today));
  const group = (index: 0 | 1) => (value: string) => {
    const rest = index ? [first!] : [];
    const next = value === NOTHING ? [] : [value as Dimension];
    ask({
      groupBy: [...rest, ...next, ...(index ? [] : second ? [second] : [])],
    });
  };
  const limits = limitsFor(draft.show, query);
  const lengths = [...new Set([...limits, query.limit ?? limits[0]!])]
    .filter(Boolean)
    .toSorted((a, b) => a - b);
  const shows = showsFor(query);
  const names = (query.groupBy ?? []).find(
    (d) => !["day", "week", "month", "year"].includes(d),
  );
  return (
    <div className="grid content-start gap-5">
      <TextField
        label="Name"
        value={draft.name}
        maxLength={80}
        placeholder={describe(draft)}
        onChange={(event) => p.onChange({ ...draft, name: event.target.value })}
      />
      <Select
        label="Measure"
        value={query.measure}
        onChange={(measure) => ask({ measure })}
        options={MEASURES}
      />
      <div className="grid gap-1">
        <span className="text-small font-medium text-ink-2">Dates</span>
        <DateRangePicker
          value={query.range}
          today={today}
          onChange={(range) => ask({ range })}
          onAsk={(range) => ask({ range })}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Select
          label="Group by"
          value={first ?? NOTHING}
          onChange={group(0)}
          options={groupOptions(dimensionsFor(query.measure, range), "Nothing")}
        />
        {first && (
          <Select
            label="Then by"
            value={second ?? NOTHING}
            onChange={group(1)}
            options={groupOptions(
              dimensionsFor(query.measure, range, first),
              "Nothing",
            )}
          />
        )}
      </div>
      {shows.length > 1 && (
        <div className="grid gap-1">
          <span className="text-small font-medium text-ink-2">Show as</span>
          <SegmentedControl
            label="Show as"
            value={draft.show}
            onChange={(show) => p.onChange(fit({ ...draft, show }, today))}
            options={shows.map((show) => ({
              value: show,
              label: SHOW_NAMES[show],
            }))}
            className="flex w-full"
          />
        </div>
      )}
      {names && (
        <div className="grid grid-cols-2 gap-3">
          <Select
            label="Show at most"
            value={String(query.limit)}
            onChange={(limit) => ask({ limit: Number(limit) })}
            options={lengths.map((n) => ({
              value: String(n),
              label: String(n),
            }))}
          />
          {/* Over time, dates give the order and the largest names are kept. */}
          {(draft.show === "table" || !second) && (
            <Select
              label="Order"
              value={query.sort ?? "value-desc"}
              onChange={(sort) =>
                ask({ sort: sort === "value-desc" ? undefined : sort })
              }
              options={[
                { value: "value-desc", label: "Largest first" },
                { value: "value-asc", label: "Smallest first" },
                { value: "label", label: "By name" },
              ]}
            />
          )}
        </div>
      )}
      <Select
        label="Compare with"
        value={query.compare ?? NOTHING}
        onChange={(compare) =>
          ask({ compare: compare === NOTHING ? undefined : compare })
        }
        options={[
          { value: NOTHING, label: "Nothing" },
          { value: "previous-period", label: "The time before" },
          ...(canCompareYear(range)
            ? [{ value: "last-year" as const, label: "A year earlier" }]
            : []),
        ]}
      />
      <div className="grid gap-1">
        <Switch
          label="Use the day it was paid"
          hint="Otherwise a spread payment counts in each of its months."
          checked={query.date === "cash"}
          onChange={(on) => ask({ date: on ? "cash" : undefined })}
        />
        <Switch
          label="Include excluded items"
          checked={!!query.includeExcluded}
          onChange={(on) => ask({ includeExcluded: on || undefined })}
        />
      </div>
    </div>
  );
}

export function Builder(p: BuilderProps) {
  const { draft, result, answered } = p;
  const { query } = draft;
  const region = useRef<HTMLDivElement>(null);
  const setFilters = (filters: Filter[], search: string) =>
    p.onChange({
      ...draft,
      query: {
        ...query,
        filters: writeQueryFilters(filters, search) || undefined,
      },
    });
  return (
    <>
      <PageHeader
        title={p.saved || draft.name.trim() ? nameOf(draft) : "New view"}
        aside={describe(draft)}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              disabled={p.busy || (p.saved && p.unchanged)}
              onClick={p.onSave}
            >
              {p.saved ? (p.unchanged ? "Saved" : "Save changes") : "Save view"}
            </Button>
            <Menu
              align="end"
              trigger={<Button disabled={!result || p.waiting}>Export</Button>}
            >
              <MenuItem onSelect={p.onCsv}>Figures as CSV</MenuItem>
              <MenuItem onSelect={p.onPicture}>Picture as PNG</MenuItem>
            </Menu>
            {p.saved && (
              <Menu
                align="end"
                trigger={
                  <IconButton label="More for this view">
                    <MoreIcon />
                  </IconButton>
                }
              >
                <SubMenu label="Pin to a dashboard">
                  {p.dashboards.map((d) => (
                    <MenuItem key={d.id} onSelect={() => p.onPin(d)}>
                      <span className="min-w-0 truncate">{d.name}</span>
                    </MenuItem>
                  ))}
                  <MenuItem onSelect={() => p.onPin()}>
                    A new dashboard
                  </MenuItem>
                </SubMenu>
                <MenuItem onSelect={p.onCopy}>Make a copy</MenuItem>
                <MenuItem onSelect={p.onDelete}>Delete view</MenuItem>
              </Menu>
            )}
          </div>
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem] lg:gap-10">
        <div className="grid min-w-0 gap-4 max-lg:sticky max-lg:top-0 max-lg:z-20 max-lg:-mx-4 max-lg:bg-bg max-lg:px-4 max-lg:py-2 md:max-lg:-mx-8 md:max-lg:px-8 lg:sticky lg:top-6">
          <Panel>
            <div
              ref={region}
              data-slot="answer"
              role="region"
              aria-label="The answer"
              aria-busy={p.waiting}
              tabIndex={0}
              className={cn(
                "rounded-panel p-4 transition-opacity max-lg:max-h-[46dvh] max-lg:overflow-y-auto md:p-6",
                answered?.show !== "figure" && "min-h-44 lg:min-h-96",
                p.waiting && result && "opacity-60",
              )}
            >
              {p.problem ? (
                <ErrorState title="No answer to that" onRetry={p.onRetry}>
                  {p.problem}
                </ErrorState>
              ) : !result || !answered ? (
                <div role="status" aria-label="Loading">
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="mt-2 h-10 w-48" />
                  <Skeleton className="mt-6 h-64" />
                </div>
              ) : (
                <div className="grid gap-5">
                  <Total
                    result={result}
                    query={answered.query}
                    size={answered.show === "figure" ? "headline" : "large"}
                  />
                  <ViewChart
                    show={answered.show}
                    query={answered.query}
                    result={result}
                    title={nameOf(draft)}
                    handle={p.handle}
                  />
                </div>
              )}
            </div>
          </Panel>
          <Notes result={result} missing={p.missing} />
        </div>
        <Section title="What to ask" className="min-w-0">
          <div className="mb-5">
            <FilterBar
              fields={p.fields}
              filters={filtersOf(query)}
              onChange={(filters) => setFilters(filters, searchOf(query))}
              search={{
                label: "Words in the transaction",
                value: searchOf(query),
                onChange: (search) => setFilters(filtersOf(query), search),
              }}
            />
          </div>
          <Controls {...p} />
        </Section>
      </div>
    </>
  );
}

export function ViewGone({ children }: { children?: ReactNode }) {
  return (
    <>
      <PageHeader title="View" />
      <Panel>
        <EmptyState
          title="This view is gone"
          actions={
            <Link to="/views" className={buttonClass()}>
              See your views
            </Link>
          }
        >
          {children ??
            "It was deleted. If that was just now, Undo brings it back."}
        </EmptyState>
      </Panel>
    </>
  );
}
