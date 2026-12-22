// Cash flow on the server: what is asked lives in the address, and every
// figure is the analytics engine's.
import type {
  AnalyticsCashFlow as Flow,
  AnalyticsCashFlowRequest,
  AnalyticsQuery as Ask,
  AnalyticsQueryResult as Result,
} from "@budget-buddy/api-client";
import { keepPreviousData, useQueries } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { SLOTS } from "@/charts/theme";
import { rangeLabel } from "@/components/date-range";
import { Button } from "@/components/ui/button";
import type { Address } from "@/lib/address";
import { api, keys, unwrap } from "@/lib/api";
import {
  fullDate,
  monthAndYear,
  monthName,
  shortDate,
  shortMonthName,
} from "@/lib/date";
import { addMonths, monthDates, monthOf } from "@/lib/months";
import {
  useAccounts,
  useCategories,
  useStatus,
  type CatalogCategory,
} from "@/lib/queries";
import { presets, type DateRange } from "@/lib/range";
import { CashFlowFirstRun } from "@/screens/first-run";
import {
  CashFlowView,
  type CashFlowData,
  type FlowItem,
  type FlowKind,
} from "./view.tsx";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** With fewer months than this chosen, the charts reach back for context. */
const FEW_MONTHS = 3;
const CONTEXT_MONTHS = 6;
const FIRST_TRENDS = 5;

const realDate = (text: unknown): text is string =>
  typeof text === "string" &&
  DATE.test(text) &&
  !Number.isNaN(Date.parse(text)) &&
  new Date(text).toISOString().startsWith(text);

/** The dates an address asks for, or this month so far. */
export function readRange(address: Address, today: string): DateRange {
  const { from, to } = address;
  return realDate(from) && realDate(to) && from <= to && from >= "1900-01-01"
    ? { from, to }
    : presets(today)[0]!.range;
}

const monthsIn = ({ from, to }: DateRange) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
  Number(to.slice(5, 7)) -
  Number(from.slice(5, 7)) +
  1;

/** What to call a time in a sentence: "February", or its two ends. */
function called(range: DateRange, today: string): string {
  const month = monthOf(range.from);
  const whole = monthDates(month);
  if (whole.from === range.from && whole.to === range.to)
    return month.slice(0, 4) === today.slice(0, 4)
      ? monthName(month)
      : monthAndYear(month);
  return monthOf(range.to).slice(0, 4) === today.slice(0, 4) &&
    range.from.slice(0, 4) === today.slice(0, 4)
    ? `${shortDate(range.from)} – ${shortDate(range.to)}`
    : rangeLabel(range);
}

const nodeName = (node: Flow["nodes"][number]) =>
  node.kind === "total"
    ? "Money in"
    : node.kind === "left"
      ? "Left over"
      : node.kind === "shortfall"
        ? "From savings"
        : node.label;

/** The engine's nodes in drawing order, each with the way to its rows. */
export function flowItems(
  flow: Flow,
  scope: Address,
  categories: ReadonlyMap<string, CatalogCategory>,
): FlowItem[] {
  const into = new Map(flow.links.map((l) => [l.target, l]));
  const cents = (node: Flow["nodes"][number]) => {
    if (node.kind !== "category" && node.kind !== "group") return node.cents;
    // Money that came back runs the other way.
    const own = into.get(node.id);
    if (node.kind === "category") return own ? node.cents : -node.cents;
    if (own) return own.cents;
    return -(
      flow.links.find((l) => l.source === node.id && l.target === "total")
        ?.cents ?? 0
    );
  };
  const groupOf = (id: string) => {
    const link = flow.links.find(
      (l) =>
        (l.target === id && l.source.startsWith("group:")) ||
        (l.source === id && l.target.startsWith("group:")),
    );
    return link?.source === id ? link.target : link?.source;
  };
  const search = (kind: FlowKind, key: string | null): Address => ({
    ...scope,
    types:
      kind === "category" || kind === "group"
        ? "regular"
        : kind === "income" || kind === "total"
          ? "income"
          : "income,regular",
    ...(kind === "category" || kind === "income"
      ? { categories: key ?? "none" }
      : kind === "group"
        ? key
          ? { groups: key }
          : { categories: "none" }
        : {}),
  });
  const items = flow.nodes.map((node): FlowItem => ({
    id: node.id,
    kind: node.kind,
    name: nodeName(node),
    cents: cents(node),
    within: node.kind === "category" ? groupOf(node.id) : undefined,
    category:
      node.kind === "category"
        ? (categories.get(node.key ?? "") ?? null)
        : null,
    search: search(node.kind, node.key),
  }));
  const bySize = (kind: FlowKind) =>
    items.filter((i) => i.kind === kind).toSorted((a, b) => b.cents - a.cents);
  const groups = bySize("group");
  const inside = bySize("category");
  return [
    ...bySize("income"),
    ...items.filter((i) => ["shortfall", "total", "left"].includes(i.kind)),
    ...groups,
    ...groups.flatMap((g) => inside.filter((c) => c.within === g.id)),
  ];
}

/** What the earlier period lacks, if the ledger starts after it does. */
function compared(flow: Flow, today: string) {
  const { previous, firstDate } = flow;
  if (!previous || !firstDate || firstDate > previous.range.to)
    return {
      before: null,
      beforeNote: firstDate
        ? `Your data starts ${fullDate(firstDate)}, so there is nothing earlier to compare`
        : undefined,
    };
  return {
    before: {
      incomeCents: previous.incomeCents,
      spentCents: previous.spendingCents,
      name: called(previous.range, today),
    },
    beforeNote:
      firstDate > previous.range.from
        ? `Your data only starts ${fullDate(firstDate)}`
        : undefined,
  };
}

export default function CashFlowScreen() {
  const navigate = useNavigate();
  const address = useSearch({ strict: false }) as Address;
  const status = useStatus();
  const accounts = useAccounts();
  const categories = useCategories();
  const today = status.data?.today;

  const range = readRange(address, today ?? "2000-01-01");
  const budget = address.date === "budget";
  const excluded = address.excluded === "1";
  const chart: DateRange =
    monthsIn(range) < FEW_MONTHS
      ? {
          from: `${addMonths(monthOf(range.to), 1 - CONTEXT_MONTHS)}-01`,
          to: range.to,
        }
      : range;

  const basis = {
    date: budget ? "budget" : "cash",
    includeExcluded: excluded,
  } as const;
  const ask = <T,>(body: Ask | AnalyticsCashFlowRequest) => ({
    // Under `months`, so a change or Undo anywhere reads it again.
    queryKey: [...keys.months, "analytics", body],
    enabled: !!today,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      unwrap(api.POST("/api/v1/analytics", { signal, body })) as Promise<T>,
  });
  const answers = useQueries({
    queries: [
      ask<Flow>({
        kind: "cash-flow",
        range,
        ...basis,
        compare: "previous-period",
      }),
      ask<Result>({
        kind: "query",
        measure: "net",
        range: chart,
        ...basis,
        groupBy: ["month", "type"],
      }),
      ask<Result>({
        kind: "query",
        measure: "spending",
        range: chart,
        ...basis,
        groupBy: ["category", "month"],
      }),
    ],
  });
  const [flow, months, trends] = answers;
  const needed = [status, accounts, categories, ...answers];

  let data: CashFlowData | undefined;
  if (today && flow.data && months.data && trends.data && categories.data) {
    const scope: Address = {
      ...range,
      ...(budget && { date: "budget" }),
      ...(!excluded && { "not.excluded": "1" }),
    };
    const lines = trends.data.groups
      .filter((g) => g.value || g.groups!.some((m) => m.value))
      .map((g) => ({
        id: g.key ?? "none",
        name: g.label,
        cents: g.groups!.map((m) => m.value),
      }));
    // A chosen category stays on the list even with nothing spent.
    for (const id of (address.trend ?? "").split(",")) {
      const known = categories.data.byId.get(id);
      if (known && !lines.some((line) => line.id === id))
        lines.push({
          id,
          name: known.name,
          cents: months.data.groups.map(() => 0),
        });
    }
    const asked = address.trend?.split(",");
    data = {
      incomeCents: flow.data.incomeCents,
      spentCents: flow.data.spendingCents,
      ...compared(flow.data, today),
      items: flowItems(flow.data, scope, categories.data.byId),
      links: flow.data.links.map((l) => ({
        from: l.source,
        to: l.target,
        cents: l.cents,
      })),
      unansweredOutCents: flow.data.unpaired.outCents,
      unansweredInCents: flow.data.unpaired.inCents,
      unansweredSearch: { ...scope, needsReview: "1", types: "transfer" },
      foreignCount: flow.data.foreignCount,
      months: months.data.groups.map((g) => {
        const of = (type: string) =>
          g.groups!.find((t) => t.key === type)?.value ?? 0;
        return {
          month: g.key!,
          inCents: of("income"),
          outCents: 0 - of("regular"),
        };
      }),
      monthsNote:
        chart === range
          ? undefined
          : `${shortMonthName(chart.from)} to ${shortMonthName(chart.to)}, for context`,
      trends: lines,
      chosen: lines
        .map((line) => line.id)
        .filter((id, at) => (asked ? asked.includes(id) : at < FIRST_TRENDS))
        .slice(0, SLOTS),
    };
  }

  const go = (change: Record<string, string | undefined>, replace = false) => {
    const search = Object.fromEntries(
      Object.entries({ ...address, ...change }).filter(
        ([, value]) => value !== undefined,
      ),
    ) as Address;
    void navigate({ to: "/cash-flow", search, replace, resetScroll: false });
  };

  if (accounts.data?.length === 0) return <CashFlowFirstRun />;
  const last = today && presets(today)[1]!.range;
  return (
    <CashFlowView
      data={data}
      failed={!data && needed.some((q) => q.isError)}
      retry={() => {
        for (const q of needed) if (q.isError) void q.refetch();
      }}
      today={today ?? range.to}
      range={range}
      onRange={(next) => go({ ...next })}
      budget={budget}
      onBudget={(on) => go({ date: on ? "budget" : undefined }, true)}
      excluded={excluded}
      onExcluded={(on) => go({ excluded: on ? "1" : undefined }, true)}
      onChosen={(ids) => go({ trend: ids.join(",") }, true)}
      onPick={(item) =>
        void navigate({ to: "/transactions", search: item.search })
      }
      onEmpty={
        last && last.from !== range.from ? (
          <Button variant="primary" onClick={() => go({ ...last })}>
            See last month
          </Button>
        ) : undefined
      }
    />
  );
}
