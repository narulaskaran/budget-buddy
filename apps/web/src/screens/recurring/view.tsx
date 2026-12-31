// The Recurring screen as it looks. It takes plain values, so the gallery's
// sample and the real screen draw the same thing.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CategoryMark } from "@/components/category";
import { MoneyAmount } from "@/components/money-amount";
import { Tag } from "@/components/tag";
import { AddLabel, Button } from "@/components/ui/button";
import { KeyHints } from "@/components/ui/kbd";
import { Panel, Rows, Section } from "@/components/ui/panel";
import { Statement } from "@/components/statement";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { dueIn, fullDate, monthName, shortDate } from "@/lib/date";
import { usePhone } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { isBusy } from "@/shell/shortcuts";
import { PageHeader } from "@/shell/page-header";
import type { Category } from "@/types";
import type { Status } from "../shared";
import { ScheduledSection, type Scheduled } from "./scheduled";

export type Show = "all" | "due" | "paid";

/** One date on the month's timeline. Cents are signed: negative is money out. */
export interface Row {
  key: string;
  billId: string;
  date: string;
  name: string;
  /** "Roommate’s share" under the bill it belongs to. */
  note?: string;
  category: Category | null;
  cents: number;
  state: "paid" | "due" | "overdue";
  /** The price before a recent change. */
  was?: number;
}

/** A bill with nothing on this month's timeline. */
export interface Quiet {
  id: string;
  name: string;
  category: Category | null;
  cents: number;
  detail: string;
}

export interface Suggestion {
  id: string;
  name: string;
  category: Category | null;
  cents: number;
  reason: string;
  charges: { date: string; cents: number }[];
}

export type RecurringProps = Status & {
  /** `YYYY-MM` */
  month: string;
  today: string;
  /** Signed cents, as the API gives them. */
  stillToCome: number;
  yearly: number;
  rows: Row[];
  quiet: Quiet[];
  ended: Quiet[];
  suggestions: Suggestion[];
  /** Charges somebody knows are coming. */
  scheduled: Scheduled[];
  show: Show;
  onShow: (show: Show) => void;
  onOpen: (id: string) => void;
  onAdd: () => void;
  onSchedule: () => void;
  onTakeBack: (id: string) => void;
  onMatch: (id: string, transactionId: string) => void;
  onDecide: (id: string, accept: boolean) => void;
  onUndo: () => void;
  /** Nothing is connected yet, so there is nothing to find bills in. */
  unconnected?: ReactNode;
};

const list = "divide-y divide-line";
const rowButton =
  "open-row flex min-h-14 w-full items-center gap-3 py-2 text-left";
const SHOWN = 3;

export function Recurring(p: RecurringProps) {
  const add = (
    <Button variant="primary" size="sm" onClick={p.onAdd}>
      <AddLabel item="bill" />
    </Button>
  );
  const [all, setAll] = useState(false);
  const phone = usePhone();
  const root = useRef<HTMLDivElement>(null);
  useKeys(root, p);

  const header = (
    <PageHeader
      title="Recurring"
      actions={
        p.status === "loading" || p.status === "ready" ? (
          <div className="flex gap-2 max-md:w-full max-md:*:flex-1">
            <Button size="sm" onClick={p.onSchedule}>
              Schedule a charge
            </Button>
            {add}
          </div>
        ) : (
          add
        )
      }
    />
  );
  if (p.status === "loading")
    return (
      <>
        {header}
        <Loading />
      </>
    );
  if (p.status === "failed")
    return (
      <>
        {header}
        <ErrorState title="Couldn’t load your bills" onRetry={p.retry}>
          Your data is safe. Check your connection and try again.
        </ErrorState>
      </>
    );
  if (p.status === "empty")
    return (
      <>
        {header}
        {p.unconnected ?? (
          <Panel>
            <EmptyState title="No bills yet" actions={add} className="py-12">
              Payments that repeat are spotted after your transactions arrive.
              You can also add one yourself.
            </EmptyState>
          </Panel>
        )}
      </>
    );

  // What is still ahead first, then what is done, the latest at the top.
  const due = p.rows.filter((r) => r.state !== "paid");
  const paid = p.rows.filter((r) => r.state === "paid").toReversed();
  const deposits = due.filter((r) => r.cents > 0).length;
  const bills = due.length - deposits;
  const upcoming = [
    bills && `${bills} bill${bills === 1 ? "" : "s"}`,
    deposits && `${deposits} deposit${deposits === 1 ? "" : "s"}`,
  ]
    .filter(Boolean)
    .join(" and ");
  const settled = paid.some((r) => r.cents > 0) ? "Paid or received" : "Paid";
  const parts = [
    {
      key: "due",
      title: due.some((r) => r.state === "overdue")
        ? "Outstanding"
        : "Upcoming",
      rows: due,
    },
    { key: "paid", title: settled, rows: paid },
  ].filter(
    (part) => part.rows.length && (p.show === "all" || p.show === part.key),
  );
  const shown = all ? p.suggestions : p.suggestions.slice(0, SHOWN);
  const month = monthName(p.month);
  const partOf = (part: (typeof parts)[number]) => (
    <div key={part.key} data-part={part.key}>
      <h3 className="flex min-h-8 items-center gap-1 bg-rail text-small font-semibold text-ink-2 max-md:-mx-4 max-md:px-4 md:rounded-tag md:px-3">
        {part.title}{" "}
        <span className="tabular font-normal text-ink-3">
          · {part.key === "due" ? upcoming : part.rows.length}
        </span>
      </h3>
      <ul
        className={cn(list, "md:px-3")}
        aria-label={`${part.title} in ${month}`}
      >
        {part.rows.map((r) => (
          <li key={r.key}>
            <TimelineRow row={r} today={p.today} onOpen={p.onOpen} />
          </li>
        ))}
      </ul>
    </div>
  );
  // A phone reads what needs an answer before what is over and done.
  const later =
    phone && p.show === "all" ? parts.filter((x) => x.key === "paid") : [];
  return (
    <div ref={root}>
      {header}
      <Statement
        aria-label="What bills take"
        className="mb-6 flex flex-wrap items-end justify-between gap-x-12 gap-y-3"
      >
        <div data-figure="still-to-come">
          <p className="font-medium">Bills left to pay in {month}</p>
          <p className="@container mt-1 min-w-56">
            <MoneyAmount
              cents={-p.stillToCome}
              size={Math.abs(p.stillToCome) > 999999 ? "large" : "hero"}
            />
          </p>
        </div>
        <div
          data-figure="yearly"
          className="pb-1 max-md:flex max-md:w-full max-md:flex-wrap max-md:items-center max-md:justify-between max-md:gap-2"
        >
          <p className="text-small text-ink-2">Annual bill total</p>
          <MoneyAmount
            cents={-p.yearly}
            size="figure"
            className="max-md:text-body max-md:font-semibold"
          />
        </div>
        {p.suggestions.length > 0 && (
          <a
            href="#suggestions"
            className="inline-flex min-h-11 w-full items-center border-t border-line-strong font-semibold text-accent-ink underline-offset-4 hover:underline max-lg:-mb-2 lg:hidden"
          >
            {p.suggestions.length === 1
              ? "Review 1 possible repeat →"
              : `Review ${p.suggestions.length} possible repeats →`}
          </a>
        )}
      </Statement>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,17fr)_minmax(19rem,11fr)] lg:gap-x-10">
        <Section
          title={month}
          action={
            <SegmentedControl
              label="Show"
              value={p.show}
              onChange={p.onShow}
              options={[
                { value: "all", label: "All" },
                { value: "due", label: "Upcoming" },
                {
                  value: "paid",
                  label: settled === "Paid" ? "Paid" : "Settled",
                },
              ]}
            />
          }
        >
          {parts.length ? (
            <div className="grid gap-4">
              {parts.filter((part) => !later.includes(part)).map(partOf)}
              {p.show === "all" && !due.length && (
                <p className="text-small text-ink-2 md:px-3">
                  Nothing left to pay in {month}.
                </p>
              )}
            </div>
          ) : (
            <Panel className="px-5 py-8 text-center">
              <p className="text-heading">
                {p.show === "paid"
                  ? "Nothing paid yet"
                  : p.show === "due"
                    ? "Nothing left to pay"
                    : `No dates in ${month}`}
              </p>
              <p className="mt-1 text-small text-ink-3">
                {p.show === "all"
                  ? "Bills due this month will show here."
                  : `Show all to see the rest of ${month}.`}
              </p>
              {p.show !== "all" && (
                <Button
                  className="mt-4"
                  size="sm"
                  onClick={() => p.onShow("all")}
                >
                  Show all
                </Button>
              )}
            </Panel>
          )}
          <KeyHints
            className="mt-3"
            hints={[
              { keys: ["J", "K"], action: "move" },
              { keys: ["↵"], action: "open or confirm" },
              { keys: ["D"], action: "dismiss" },
              { keys: ["N"], action: "add" },
              { keys: ["Z"], action: "undo" },
            ]}
          />
        </Section>
        <div className="grid min-w-0 gap-8">
          <ScheduledSection
            items={p.scheduled}
            today={p.today}
            onTakeBack={p.onTakeBack}
            onMatch={p.onMatch}
          />
          <div id="suggestions" className="scroll-mt-20">
            <Section
              title="Suggestions"
              aside={p.suggestions.length ? "Do these repeat?" : undefined}
            >
              {p.suggestions.length ? (
                <Rows>
                  <ul className={list}>
                    {shown.map((s) => (
                      <SuggestionRow
                        key={s.id}
                        suggestion={s}
                        year={p.today.slice(0, 4)}
                        onDecide={p.onDecide}
                        onOpen={p.onOpen}
                      />
                    ))}
                  </ul>
                  {p.suggestions.length > SHOWN && (
                    <div className="border-t border-line p-2 text-center">
                      <Button
                        variant="quiet"
                        size="sm"
                        aria-expanded={all}
                        onClick={() => setAll(!all)}
                      >
                        {all
                          ? "Show fewer"
                          : `Show ${p.suggestions.length - SHOWN} more`}
                      </Button>
                    </div>
                  )}
                </Rows>
              ) : (
                <p className="text-aside text-ink-3">All caught up.</p>
              )}
            </Section>
          </div>
          {p.quiet.length > 0 && (
            <Section title={`Not due in ${month}`}>
              <Quietly items={p.quiet} onOpen={p.onOpen} />
            </Section>
          )}
          {p.ended.length > 0 && (
            <Section title="Probably ended" aside="No charge for a while.">
              <Quietly items={p.ended} onOpen={p.onOpen} />
            </Section>
          )}
          {later.map(partOf)}
        </div>
      </div>
    </div>
  );
}

function TimelineRow({
  row: r,
  today,
  onOpen,
}: {
  row: Row;
  today: string;
  onOpen: (id: string) => void;
}) {
  return (
    <button
      type="button"
      data-row=""
      data-bill={r.billId}
      data-occurrence={r.key}
      className={cn(rowButton, r.state === "paid" && "min-h-13 py-2")}
      onClick={() => onOpen(r.billId)}
    >
      <span className="tabular w-12 shrink-0 text-small text-ink-2 max-sm:hidden">
        {shortDate(r.date)}
      </span>
      <CategoryMark category={r.category} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 font-medium break-words">{r.name}</span>
        <span className="flex flex-wrap items-center gap-x-2 text-small text-ink-2">
          <span className="tabular sm:hidden">{shortDate(r.date)}</span>
          {r.state === "paid" ? null : r.state === "overdue" ? (
            <Tag tone="over">Overdue</Tag>
          ) : (
            <span>
              {r.cents > 0 ? "Expected" : "Due"} {dueIn(r.date, today)}
            </span>
          )}
          {r.note && <span>{r.note}</span>}
          {r.was !== undefined && (
            <span>
              Was <MoneyAmount cents={r.was} kind="flow" />
            </span>
          )}
        </span>
      </span>
      <MoneyAmount cents={r.cents} kind="flow" size="row" />
    </button>
  );
}

function SuggestionRow({
  suggestion: s,
  year,
  onDecide,
  onOpen,
}: {
  suggestion: Suggestion;
  year: string;
  onDecide: (id: string, accept: boolean) => void;
  onOpen: (id: string) => void;
}) {
  return (
    <li
      tabIndex={0}
      data-row=""
      data-suggestion={s.id}
      data-bill={s.id}
      aria-label={`Suggestion: ${s.name}`}
      className="grid gap-2 py-4 focus-visible:rounded-control"
    >
      <button
        type="button"
        className="flex min-h-11 items-center gap-3 rounded-control text-left hover:bg-hover md:min-h-8"
        onClick={() => onOpen(s.id)}
      >
        <CategoryMark category={s.category} size="sm" />
        <span className="line-clamp-2 min-w-0 flex-1 font-semibold break-words">
          {s.name}
        </span>
        <MoneyAmount cents={s.cents} kind="flow" size="row" />
      </button>
      <p className="text-small text-ink-2">{s.reason}</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-small text-ink-3">
        {s.charges.slice(-4).map((c, i) => (
          <li key={i}>
            {/* Yearly charges share a month and day, so say the year. */}
            {c.date.startsWith(year)
              ? shortDate(c.date)
              : fullDate(c.date)}{" "}
            <MoneyAmount cents={c.cents} kind="flow" />
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button
          size="sm"
          aria-label={`Confirm ${s.name}`}
          onClick={() => onDecide(s.id, true)}
        >
          Confirm
        </Button>
        <Button
          variant="quiet"
          size="sm"
          aria-label={`Dismiss ${s.name}`}
          onClick={() => onDecide(s.id, false)}
        >
          Dismiss
        </Button>
      </div>
    </li>
  );
}

function Quietly({
  items,
  onOpen,
}: {
  items: Quiet[];
  onOpen: (id: string) => void;
}) {
  return (
    <Rows>
      <ul className={list}>
        {items.map((b) => (
          <li key={b.id}>
            <button
              type="button"
              data-row=""
              data-bill={b.id}
              className={rowButton}
              onClick={() => onOpen(b.id)}
            >
              <CategoryMark category={b.category} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 font-medium break-words">
                  {b.name}
                </span>
                <span className="block text-small text-ink-3">{b.detail}</span>
              </span>
              <MoneyAmount cents={b.cents} kind="flow" size="row" />
            </button>
          </li>
        ))}
      </ul>
    </Rows>
  );
}

/** The page's own shape, so nothing moves when the figures arrive. */
function Loading() {
  return (
    <div role="status" aria-label="Loading">
      <Statement
        aria-hidden
        className="mb-6 flex flex-wrap items-end justify-between gap-x-12 gap-y-3"
      >
        <div>
          <Skeleton className="h-4 w-44" />
          <Skeleton className="mt-2 h-14 w-56" />
        </div>
        <Skeleton className="h-10 w-32" />
      </Statement>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,17fr)_minmax(19rem,11fr)] lg:gap-x-10">
        {[7, 4].map((count, column) => (
          <div key={count} className={cn(column && "max-lg:hidden")}>
            <Skeleton className="mb-3 h-8 w-32" />
            <Rows className={list}>
              {Array.from({ length: count }, (_, i) => (
                <div key={i} className="flex h-14 items-center gap-3">
                  <Skeleton className="size-7 rounded-control" />
                  <Skeleton className="h-4 flex-1" />
                  <Skeleton className="h-4 w-16" />
                </div>
              ))}
            </Rows>
          </div>
        ))}
      </div>
    </div>
  );
}

/** J and K move, N adds, Z undoes; on a suggestion Enter, D and O answer it. */
function useKeys(
  root: React.RefObject<HTMLDivElement | null>,
  p: RecurringProps,
) {
  const latest = useRef(p);
  latest.current = p;
  useEffect(() => {
    const rows = () => [
      ...(root.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []),
    ];
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isBusy(e)) return;
      const key = e.key.toLowerCase();
      const { onAdd, onUndo, onDecide, onOpen } = latest.current;
      const all = rows();
      const at = all.findIndex((el) => el.contains(document.activeElement));
      if (key === "j" || key === "k") {
        const to = at < 0 ? 0 : at + (key === "j" ? 1 : -1);
        all[Math.max(0, Math.min(all.length - 1, to))]?.focus();
      } else if (key === "n") onAdd();
      else if (key === "z") onUndo();
      else {
        const card = all[at];
        const id = card?.dataset.suggestion;
        if (!card || !id) return;
        if (key === "o") onOpen(id);
        else if (key === "d" || (key === "enter" && e.target === card)) {
          // The next card takes the focus of the one that leaves.
          const after = (all[at + 1] ?? all[at - 1])?.dataset.bill;
          onDecide(id, key === "enter");
          requestAnimationFrame(() =>
            root.current
              ?.querySelector<HTMLElement>(`[data-row][data-bill="${after}"]`)
              ?.focus(),
          );
        } else return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [root]);
}
