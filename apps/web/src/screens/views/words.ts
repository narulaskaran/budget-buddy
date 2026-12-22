// A saved view in words, and as rows: the one reading of an answer that the
// table, the drawings, the CSV and the picture all share.
import {
  csvLine,
  csvText,
  CSV_START,
  decimal,
  isPeriod,
  resolveRange,
  showsFor,
  type DateRange,
  type Show,
} from "@budget-buddy/domain";
import type {
  AnalyticsQueryResult as Result,
  SavedQuery,
  SavedView,
} from "@budget-buddy/api-client";
import type { Filter } from "@/components/filter-bar";
import { askedLabel, rangeLabel } from "@/components/date-range";
import { readFilters, writeFilters, type Address } from "@/lib/address";
import { fullDate, monthAndYear, shortDate, shortMonthName } from "@/lib/date";
import { compactMoney, formatMoney } from "@/lib/money";

export type { Result, SavedQuery, SavedView, Show };
export type Dimension = NonNullable<SavedQuery["groupBy"]>[number];
export type Measure = SavedQuery["measure"];
/** A view being made. It has no id until it is saved. */
export interface Draft {
  name: string;
  show: Show;
  query: SavedQuery;
}

export const MEASURES: { value: Measure; label: string }[] = [
  { value: "spending", label: "Spending" },
  { value: "income", label: "Income" },
  { value: "net", label: "Income less spending" },
  { value: "average", label: "Average spending a month" },
  { value: "count", label: "Number of transactions" },
];
export const measureName = (measure: Measure) =>
  MEASURES.find((m) => m.value === measure)!.label;

const DIMENSIONS: Record<Dimension, { label: string; many: string }> = {
  category: { label: "Category", many: "categories" },
  group: { label: "Group", many: "groups" },
  merchant: { label: "Merchant", many: "merchants" },
  account: { label: "Account", many: "accounts" },
  tag: { label: "Tag", many: "tags" },
  type: { label: "Type", many: "types" },
  day: { label: "Day", many: "days" },
  week: { label: "Week", many: "weeks" },
  month: { label: "Month", many: "months" },
  year: { label: "Year", many: "years" },
};
export const dimensionName = (d: Dimension) => DIMENSIONS[d].label;
export const manyOf = (d: Dimension) => DIMENSIONS[d].many;

export const SHOW_NAMES: Record<Show, string> = {
  bars: "Bars",
  line: "Line",
  donut: "Donut",
  table: "Table",
  figure: "Figure",
};

const daysIn = ({ from, to }: DateRange) =>
  (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;

/** What the answer can be broken down by. Bars for 3,000 days help no one. */
export function dimensionsFor(
  measure: Measure,
  range: DateRange,
  first?: Dimension,
): Dimension[] {
  const days = daysIn(range);
  return (Object.keys(DIMENSIONS) as Dimension[]).filter((d) => {
    if (d === first) return false;
    if (d === "type") return measure === "net" || measure === "count";
    if (measure === "average" && (d === "day" || d === "week")) return false;
    if (d === "day") return days <= 400;
    if (d === "week") return days <= 1200;
    return true;
  });
}

export const canCompareYear = ({ from, to }: DateRange) =>
  to < `${Number(from.slice(0, 4)) + 1}${from.slice(4)}`;

/** The list lengths that suit a drawing: a chart has eight colours at most. */
export function limitsFor(show: Show, query: SavedQuery): number[] {
  const { groupBy = [] } = query;
  if (!groupBy.some((d) => !isPeriod(d))) return [];
  return show === "table"
    ? [10, 25, 50, 100, 1000]
    : show === "donut" || groupBy.length > 1
      ? [3, 5, 7]
      : [5, 10, 20];
}

/** The draft with whatever no longer fits together put right. */
export function fit({ name, show, query }: Draft, today: string): Draft {
  const range = resolveRange(query.range, today);
  const groupBy: Dimension[] = [];
  for (const d of query.groupBy ?? [])
    if (dimensionsFor(query.measure, range, groupBy[0]).includes(d))
      groupBy.push(d);
  const compare =
    query.compare === "last-year" && !canCompareYear(range)
      ? undefined
      : query.compare;
  const next: SavedQuery = { ...query, groupBy, compare };
  const shows = showsFor(next);
  const shown = shows.includes(show) ? show : shows[0]!;
  const limits = limitsFor(shown, next);
  next.limit = limits.length
    ? Math.min(query.limit ?? Infinity, limits.at(-1)!)
    : undefined;
  if (!limits.length) next.sort = undefined;
  // Without empty fields, so that two drafts that ask the same are equal.
  const clean = Object.fromEntries(
    Object.entries(next).filter(
      ([, value]) =>
        value !== undefined &&
        value !== "" &&
        value !== false &&
        !(Array.isArray(value) && value.length === 0),
    ),
  ) as SavedQuery;
  return { name, show: shown, query: clean };
}

export const firstDraft: Draft = {
  name: "",
  show: "bars",
  query: {
    measure: "spending",
    range: { last: 1, unit: "month", until: "today" },
    groupBy: ["category"],
    limit: 10,
  },
};

/** Somewhere to start, for someone with no views yet. */
export const EXAMPLES: Draft[] = [
  {
    name: "Where this month went",
    show: "donut",
    query: { ...firstDraft.query, limit: 7 },
  },
  {
    name: "Spending by month",
    show: "bars",
    query: {
      measure: "spending",
      range: { last: 12, unit: "month", until: "today" },
      groupBy: ["month", "group"],
      limit: 5,
    },
  },
  {
    name: "Biggest merchants this year",
    show: "table",
    query: {
      measure: "spending",
      range: { last: 1, unit: "year", until: "today" },
      groupBy: ["merchant"],
      limit: 25,
    },
  },
];

const lower = (text: string) => text[0]!.toLowerCase() + text.slice(1);

/** "Spending by month and category, last 12 months" */
export function describe({ query }: Pick<Draft, "query">): string {
  const by = (query.groupBy ?? []).map((d) => lower(dimensionName(d)));
  const dates =
    "from" in query.range
      ? rangeLabel(query.range)
      : lower(askedLabel(query.range));
  const than =
    query.compare === "last-year"
      ? ", against a year earlier"
      : query.compare
        ? ", against the time before"
        : "";
  return `${measureName(query.measure)}${by.length ? ` by ${by.join(" and ")}` : ""}, ${dates}${than}`;
}

export const nameOf = (draft: Draft) => draft.name.trim() || describe(draft);

// ---- Filters, as the address and the engine write them

const asAddress = (query: SavedQuery): Address =>
  Object.fromEntries(new URLSearchParams(String(query.filters ?? "")));
export const filtersOf = (query: SavedQuery): Filter[] =>
  readFilters(asAddress(query));
export const searchOf = (query: SavedQuery) => asAddress(query).search ?? "";
export function writeQueryFilters(filters: Filter[], search: string) {
  const address = writeFilters(filters);
  if (search) address.search = search;
  return new URLSearchParams(address).toString();
}

const TYPES: Record<Measure, string | undefined> = {
  spending: "regular",
  average: "regular",
  income: "income",
  net: "income,regular",
  count: undefined,
};

/** Where to see what a figure is made of, if the list can ask for it. */
export function rowsBehind(
  result: Result,
  query: SavedQuery,
  keys: (string | null)[] = [],
): Address | undefined {
  const filters = asAddress(query);
  const search: Address = { ...filters, ...result.range };
  if (result.date === "budget") search.date = "budget";
  if (!query.includeExcluded && filters.excluded !== "1")
    search["not.excluded"] = "1";
  const types = TYPES[result.measure];
  if (types) {
    if (filters.types && filters.types !== types) return undefined;
    search.types = types;
  }
  for (const [i, key] of keys.entries()) {
    const d = result.groupBy[i]!;
    if (isPeriod(d)) {
      const { from, to } = periodDates(d, key!);
      if (from > search.from!) search.from = from;
      if (to < search.to!) search.to = to;
    } else if (d === "merchant" || (key === null && d !== "category")) {
      if (d !== "group") return undefined;
      search.categories = "none";
    } else if (d === "tag" && filters.tags) return undefined;
    else {
      const field = {
        category: "categories",
        group: "groups",
        account: "accounts",
        tag: "tags",
        type: "types",
      }[d as "category" | "group" | "account" | "tag" | "type"];
      search[field] = key ?? "none";
    }
  }
  return search;
}

// ---- Dates along the bottom

function periodDates(d: Dimension, key: string): DateRange {
  if (d === "year") return { from: `${key}-01-01`, to: `${key}-12-31` };
  if (d === "day") return { from: key, to: key };
  const end = new Date(`${d === "month" ? `${key}-01` : key}T00:00:00Z`);
  if (d === "month") end.setUTCMonth(end.getUTCMonth() + 1, 0);
  else end.setUTCDate(end.getUTCDate() + 6);
  return {
    from: d === "month" ? `${key}-01` : key,
    to: end.toISOString().slice(0, 10),
  };
}

export const shortPeriod: Partial<Record<Dimension, (key: string) => string>> =
  {
    day: shortDate,
    week: shortDate,
    month: shortMonthName,
    year: (key) => key,
  };
export const longPeriod: Partial<Record<Dimension, (key: string) => string>> = {
  day: fullDate,
  week: (key) => `Week of ${fullDate(key)}`,
  month: monthAndYear,
  year: (key) => key,
};

// ---- Values

const whole = new Intl.NumberFormat("en-US");
export const isCount = (measure: Measure) => measure === "count";
export const formatValue = (measure: Measure) =>
  isCount(measure)
    ? (n: number) => whole.format(n)
    : (n: number) => formatMoney(n);
export const axisValue = (measure: Measure) =>
  isCount(measure) ? (n: number) => whole.format(n) : compactMoney;

// ---- Rows

export interface Line {
  /** One for each thing it is grouped by; "Total" where it sums them. */
  labels: string[];
  keys: (string | null)[];
  value: number;
  previous?: number;
  /** The groups past the limit, together. */
  other?: true;
}

const labelOf = (d: Dimension, group: { key: string | null; label: string }) =>
  longPeriod[d]?.(group.key!) ?? group.label;

/** An answer line by line, as the table shows it. */
export function linesOf(result: Result, show: Show): Line[] {
  const [first, second] = result.groupBy;
  if (!first)
    return [
      {
        labels: [],
        keys: [],
        value: result.total,
        previous: result.previousTotal,
      },
    ];
  const lines: Line[] = [];
  for (const group of result.groups) {
    const { key, value, previous, other } = group;
    const label = labelOf(first, group);
    if (!second) {
      lines.push({ labels: [label], keys: [key], value, previous, other });
      continue;
    }
    const inner = group.groups!.filter((g) => g.value || g.previous);
    // Nothing in this one at all: a line in a list, a gap in a chart.
    if (show === "table" && inner.length === 0 && !value && !previous) continue;
    if (show === "table")
      lines.push({
        labels: [label, "Total"],
        keys: [key],
        value,
        previous,
        other,
      });
    for (const g of inner)
      lines.push({
        labels: [label, labelOf(second, g)],
        keys: [key, g.key],
        value: g.value,
        previous: g.previous,
        other: other ?? g.other,
      });
  }
  return lines;
}

/** The figures on screen, and nothing else, for a spreadsheet. */
export function toCsv(result: Result, show: Show): string {
  const amount = isCount(result.measure) ? String : decimal;
  const measure = measureName(result.measure);
  const lines = linesOf(result, show);
  const grouped = result.groupBy.length > 0;
  const before = result.previousRange;
  const row = (labels: string[], value: number, previous?: number) =>
    csvLine([
      ...labels.map(csvText),
      amount(value),
      ...(before ? [amount(previous ?? 0)] : []),
    ]);
  return (
    CSV_START +
    csvLine([
      ...result.groupBy.map(dimensionName),
      measure,
      ...(before ? [`${measure}, ${before.from} to ${before.to}`] : []),
    ]) +
    lines.map((l) => row(l.labels, l.value, l.previous)).join("") +
    (grouped
      ? row(
          result.groupBy.map((_, i) => (i ? "" : "Total")),
          result.total,
          result.previousTotal,
        )
      : "")
  );
}

/** "Where this month went 2026-03-01 to 2026-03-18" */
export const fileName = (name: string, { from, to }: DateRange) =>
  `${
    name
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim() || "View"
  } ${from} to ${to}`;
