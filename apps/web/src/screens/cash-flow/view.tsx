// Cash flow as drawn: the sample and the real screen both come here, each with
// its own figures. Without data it holds the page's shape.
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { InOutChart, type InOut } from "@/charts/bar-chart";
import { SankeyChart, type FlowLink } from "@/charts/sankey-chart";
import { SLOTS } from "@/charts/theme";
import { TrendChart, type TrendSeries } from "@/charts/trend-chart";
import { CategoryMark } from "@/components/category";
import { DateRangePicker } from "@/components/date-range";
import { Kpi } from "@/components/kpi";
import { MoneyAmount } from "@/components/money-amount";
import { Tag } from "@/components/tag";
import { Button } from "@/components/ui/button";
import { Checkbox, Switch } from "@/components/ui/field";
import { Panel, Section } from "@/components/ui/panel";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Statement } from "@/components/statement";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import type { Address } from "@/lib/address";
import { formatMoney } from "@/lib/money";
import type { DateRange } from "@/lib/range";
import { usePhone } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { CashFlowArt } from "@/shell/art";
import { PageHeader } from "@/shell/page-header";
import type { Category } from "@/types";

export type FlowKind =
  "income" | "total" | "group" | "category" | "left" | "shortfall";

export interface FlowItem {
  id: string;
  kind: FlowKind;
  name: string;
  /** Below zero where a category gave back more than it took. */
  cents: number;
  /** A category's group. */
  within?: string;
  category?: Category | null;
  /** The transactions behind it. */
  search: Address;
}

export interface CashFlowData {
  incomeCents: number;
  spentCents: number;
  /** The same totals before, and what to call that time. */
  before: { incomeCents: number; spentCents: number; name: string } | null;
  /** Said where the earlier period is missing, or only partly there. */
  beforeNote?: string;
  items: FlowItem[];
  links: FlowLink[];
  unansweredOutCents: number;
  unansweredInCents: number;
  /** Where those wait for an answer. */
  unansweredSearch: Address;
  foreignCount: number;
  months: InOut[];
  /** Said when the charts reach further back than the dates chosen. */
  monthsNote?: string;
  /** Most spent first. */
  trends: (TrendSeries & { id: string })[];
  chosen: string[];
}

export interface CashFlowViewProps {
  data?: CashFlowData;
  failed?: boolean;
  retry: () => void;
  today: string;
  range: DateRange;
  onRange: (range: DateRange) => void;
  budget: boolean;
  onBudget: (on: boolean) => void;
  excluded: boolean;
  onExcluded: (on: boolean) => void;
  onChosen: (ids: string[]) => void;
  onPick: (item: FlowItem) => void;
  /** Offered when the dates hold nothing. */
  onEmpty: ReactNode;
}

const NEUTRAL: readonly FlowKind[] = ["income", "total", "left", "shortfall"];
/** Categories offered before "Show all". */
const FIRST_CHOICES = 8;
/** The end of a flow that says the most: a category before its group. */
const TELLING: readonly FlowKind[] = [
  "category",
  "group",
  "income",
  "left",
  "shortfall",
  "total",
];

function Row({
  item,
  most,
  color,
}: {
  item: FlowItem;
  most: number;
  color: string;
}) {
  const inner = item.kind === "category";
  return (
    <li
      data-flow={item.id}
      className={cn(
        "relative flex min-h-12 items-center gap-3 py-2",
        inner && "pl-3",
      )}
    >
      {inner && <CategoryMark size="sm" category={item.category ?? null} />}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <Link
            to="/transactions"
            search={item.search}
            className={cn(
              "min-w-0 break-words before:absolute before:inset-0 before:rounded-control hover:underline",
              !inner && "font-semibold",
            )}
          >
            {item.name}
            {item.cents < 0 && (
              <Tag tone="good" className="ml-2">
                Money back
              </Tag>
            )}
          </Link>
          <MoneyAmount cents={item.cents} size="row" />
        </div>
        <div aria-hidden="true" className="mt-1 h-1.5">
          <span
            data-mark="fill"
            className="block h-full min-w-0.5 rounded-full"
            style={{
              width: `${(Math.abs(item.cents) / most) * 100}%`,
              background: color,
              opacity: inner ? 0.6 : 1,
            }}
          />
        </div>
      </div>
    </li>
  );
}

/** The same flows as a list: the phone's form, and the way in by keyboard. */
function FlowList({ data }: { data: CashFlowData }) {
  const most = Math.max(1, ...data.items.map((i) => Math.abs(i.cents)));
  const groups = data.items.filter((i) => i.kind === "group");
  const color = (id: string | undefined) => {
    const at = groups.findIndex((g) => g.id === id);
    return `var(--chart-${at >= 0 && at < SLOTS ? at + 1 : "other"})`;
  };
  const of = (...kinds: FlowKind[]) =>
    data.items.filter((i) => kinds.includes(i.kind));
  const list = (title: string, rows: FlowItem[]) =>
    rows.length > 0 && (
      <div className="mb-5 break-inside-avoid">
        <h3 className="border-b border-line pb-1 text-small text-ink-3">
          {title}
        </h3>
        <ul>
          {rows.map((item) => (
            <Row
              key={item.id}
              item={item}
              most={most}
              color={color(item.kind === "group" ? item.id : item.within)}
            />
          ))}
        </ul>
      </div>
    );
  return (
    <div className="gap-10 md:columns-2">
      {list("Money in", of("income", "shortfall"))}
      {groups.map((group) => {
        const inside = data.items.filter((i) => i.within === group.id);
        return (
          <ul key={group.id} className="mb-3 break-inside-avoid">
            <Row item={group} most={most} color={color(group.id)} />
            {/* A lone category that repeats its group says nothing new. */}
            {(inside.length > 1 || inside[0]?.name !== group.name) &&
              inside.map((item) => (
                <Row
                  key={item.id}
                  item={item}
                  most={most}
                  color={color(group.id)}
                />
              ))}
          </ul>
        );
      })}
      {list("What’s left", of("left"))}
    </div>
  );
}

type Look = "diagram" | "list";

function Diagram({
  data,
  onPick,
}: {
  data: CashFlowData;
  onPick: (item: FlowItem) => void;
}) {
  const byId = new Map(data.items.map((i) => [i.id, i]));
  const ends = data.items.filter(
    (i) => i.kind === "category" || i.kind === "left",
  );
  return (
    <SankeyChart
      nodes={data.items.map((i) => ({
        id: i.id,
        name: i.name,
        within: i.within,
        neutral: NEUTRAL.includes(i.kind),
        last: i.kind === "left",
      }))}
      links={data.links}
      summary={`${formatMoney(data.incomeCents)} came in and ${formatMoney(data.spentCents)} was spent, by group and category.`}
      height={Math.max(300, 160 + ends.length * 24)}
      onPick={(id, link) => {
        const picked = (link ? [link.from, link.to] : [id])
          .flatMap((end) => byId.get(end) ?? [])
          .toSorted(
            (a, b) => TELLING.indexOf(a.kind) - TELLING.indexOf(b.kind),
          );
        if (picked[0]) onPick(picked[0]);
      }}
    />
  );
}

/** Where the money went, drawn or listed. A phone has room for the list only. */
function Flows({
  data,
  onPick,
}: {
  data: CashFlowData;
  onPick: (item: FlowItem) => void;
}) {
  const phone = usePhone();
  const [look, choose] = useState<Look>("diagram");
  return (
    <Section
      title="Where it went"
      aside="Choose any part to see its transactions"
      action={
        !phone && (
          <SegmentedControl
            label="Show as"
            value={look}
            onChange={choose}
            options={[
              { value: "diagram", label: "Diagram" },
              { value: "list", label: "List" },
            ]}
          />
        )
      }
    >
      <div
        data-slot="flows"
        className="min-w-0 border-t border-line-strong pt-4"
      >
        {phone || look === "list" ? (
          <FlowList data={data} />
        ) : (
          <Diagram data={data} onPick={onPick} />
        )}
      </div>
    </Section>
  );
}

function Answer({ data }: { data: CashFlowData }) {
  const { before } = data;
  const left = data.incomeCents - data.spentCents;
  const since = (cents: number, was?: number) =>
    before && was !== undefined
      ? { deltaCents: cents - was, versus: before.name }
      : {};
  const change = before && left - (before.incomeCents - before.spentCents);
  return (
    <Statement
      aria-label="What came in and went out"
      className="flex flex-wrap items-start justify-between gap-x-10 gap-y-4"
    >
      <div data-slot="left">
        <p className="font-medium">
          {left < 0 ? "Spent beyond your income" : "Left after spending"}
        </p>
        <MoneyAmount
          size={Math.abs(left) < 100_000_00 ? "headline" : "large"}
          className="mt-1"
          cents={Math.abs(left)}
        />
        <p className="tabular mt-1.5 text-small text-ink-2">
          {change !== null &&
            (change === 0
              ? `The same as ${before!.name}`
              : `${formatMoney(Math.abs(change))} ${change > 0 ? "better" : "worse"} than ${before!.name}`)}
          {data.beforeNote && (
            <>
              {change !== null && ". "}
              {data.beforeNote}
            </>
          )}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-x-6 max-md:w-full max-md:border-t max-md:border-line-strong max-md:pt-3 md:gap-x-10 md:pt-1">
        {[
          {
            label: "Income",
            cents: data.incomeCents,
            was: before?.incomeCents,
            up: true,
          },
          {
            label: "Spending",
            cents: data.spentCents,
            was: before?.spentCents,
            up: false,
          },
        ].map(({ label, cents, was, up }) => (
          <div key={label} data-slot={label.toLowerCase()}>
            <Kpi
              label={label}
              cents={cents}
              upIsGood={up}
              {...since(cents, was)}
            />
          </div>
        ))}
      </div>
    </Statement>
  );
}

function Notes({ data }: { data: CashFlowData }) {
  const { unansweredOutCents: out, unansweredInCents: back } = data;
  if (!out && !back && !data.foreignCount) return null;
  return (
    <ul data-slot="notes" className="grid gap-1 text-small text-ink-2">
      {(out > 0 || back > 0) && (
        <li>
          <Link
            to="/transactions"
            search={data.unansweredSearch}
            className="font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-current"
          >
            {[
              out && `${formatMoney(out)} out`,
              back && `${formatMoney(back)} in`,
            ]
              .filter(Boolean)
              .join(" and ")}
          </Link>{" "}
          isn’t counted until you say if it’s a transfer.
        </li>
      )}
      {data.foreignCount > 0 && (
        <li>
          {data.foreignCount === 1
            ? "One transaction in another currency isn’t counted."
            : `${data.foreignCount.toLocaleString("en-US")} transactions in other currencies aren’t counted.`}
        </li>
      )}
    </ul>
  );
}

/** What the figures count. A phone folds it away and says what is on. */
function Counting(props: CashFlowViewProps) {
  const phone = usePhone();
  const switches = (
    <div className="grid gap-x-10 gap-y-4 lg:grid-cols-2">
      <Switch
        label="Use budget dates"
        hint="Counts a spread payment in each of its months, not on the day it was paid."
        checked={props.budget}
        onChange={props.onBudget}
      />
      <Switch
        label="Include excluded items"
        hint="Also counts what you chose to leave out of your totals."
        checked={props.excluded}
        onChange={props.onExcluded}
      />
    </div>
  );
  if (!phone) return switches;
  const on = [
    props.budget && "budget dates",
    props.excluded && "excluded items",
  ].filter(Boolean);
  return (
    <details className="border-b border-line">
      <summary className="min-h-11 cursor-pointer content-center text-small font-medium text-ink-2">
        What’s counted{on.length > 0 && `: with ${on.join(" and ")}`}
      </summary>
      <div className="pt-1 pb-4">{switches}</div>
    </details>
  );
}

function Trends({
  data,
  onChosen,
}: {
  data: CashFlowData;
  onChosen: (ids: string[]) => void;
}) {
  const { chosen, trends } = data;
  const full = chosen.length >= SLOTS;
  const [all, setAll] = useState(false);
  const shown = all
    ? trends
    : trends.filter((t, at) => at < FIRST_CHOICES || chosen.includes(t.id));
  return (
    <>
      <TrendChart
        months={data.months.map((m) => m.month)}
        series={trends.filter((t) => chosen.includes(t.id))}
        summary="Spending by month in the categories chosen below."
        empty={
          trends.length
            ? "Choose a category below to see it month by month."
            : undefined
        }
      />
      {trends.length > 0 && (
        <fieldset className="mt-3">
          <legend className="text-small text-ink-3">
            {full
              ? `Categories: ${SLOTS} is the most at once`
              : "Categories to compare"}
          </legend>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-x-4">
            {shown.map((t) => (
              <Checkbox
                key={t.id}
                label={t.name}
                checked={chosen.includes(t.id)}
                disabled={full && !chosen.includes(t.id)}
                onChange={(on) =>
                  onChosen(
                    on ? [...chosen, t.id] : chosen.filter((id) => id !== t.id),
                  )
                }
              />
            ))}
          </div>
          {trends.length > FIRST_CHOICES &&
            (all || shown.length < trends.length) && (
              <Button
                variant="quiet"
                size="sm"
                className="-ml-3"
                aria-expanded={all}
                onClick={() => setAll(!all)}
              >
                {all ? "Show fewer" : `Show all ${trends.length}`}
              </Button>
            )}
        </fieldset>
      )}
    </>
  );
}

function Waiting() {
  return (
    <div role="status" aria-label="Loading cash flow" className="grid gap-8">
      <Statement
        aria-hidden
        className="flex flex-wrap items-start justify-between gap-x-10 gap-y-4"
      >
        <div>
          <Skeleton className="h-4 w-36" />
          <Skeleton className="mt-2 h-14 w-64" />
          <Skeleton className="mt-3 h-4 w-52" />
        </div>
        <Skeleton className="h-16 w-72 max-w-full" />
      </Statement>
      <div className="grid gap-6 lg:grid-cols-2">
        <Skeleton className="h-11" />
        <Skeleton className="h-11" />
      </div>
      <Skeleton className="h-[26rem] rounded-panel" />
      <div className="grid gap-8 xl:grid-cols-2">
        <Skeleton className="h-72" />
        <Skeleton className="h-72" />
      </div>
    </div>
  );
}

export function CashFlowView(props: CashFlowViewProps) {
  const { data } = props;
  const nothing =
    data &&
    data.items.length === 0 &&
    !data.months.some((m) => m.inCents || m.outCents);
  return (
    <>
      <PageHeader
        title="Cash flow"
        actions={
          <DateRangePicker
            today={props.today}
            value={props.range}
            onChange={props.onRange}
          />
        }
      />
      {props.failed ? (
        <ErrorState title="Couldn’t load your cash flow" onRetry={props.retry}>
          Your data is fine. Check your connection and try again.
        </ErrorState>
      ) : !data ? (
        <Waiting />
      ) : (
        <div className="grid min-w-0 gap-8">
          <div className="grid gap-4">
            {data.items.length > 0 && <Answer data={data} />}
            <Notes data={data} />
            <Counting {...props} />
          </div>
          {data.items.length > 0 ? (
            <Flows data={data} onPick={props.onPick} />
          ) : (
            <Panel>
              <EmptyState
                art={<CashFlowArt />}
                title="No money moved in these dates"
                actions={props.onEmpty}
              >
                Income and spending will flow here as soon as there is some.
              </EmptyState>
            </Panel>
          )}
          {!nothing && (
            <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
              <Section title="Income and spending" aside={data.monthsNote}>
                <InOutChart months={data.months} height={260} />
              </Section>
              <Section title="Category trends" aside={data.monthsNote}>
                <Trends data={data} onChosen={props.onChosen} />
              </Section>
            </div>
          )}
        </div>
      )}
    </>
  );
}
