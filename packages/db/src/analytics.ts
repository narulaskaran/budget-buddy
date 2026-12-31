// The analytics engine: one validated request, answered from v_ledger_lines.
// Overview, cash flow, saved views, dashboards, exports and MCP all ask here,
// so that no surface adds up money a second time.
import {
  addDays,
  addMonths,
  daysBetween,
  daysInMonth,
  monthEnd,
  monthOf,
  resolveRange,
  RANGE_UNITS,
  weekOf,
  type DateRange,
  type MonthSummary,
  type RangeUnit,
  type RelativeRange,
} from "@budget-buddy/domain";
import { negate, total } from "../../domain/src/money.ts";
import { completeMonths } from "./budgets.ts";
import type { Db } from "./database.ts";
import { categoryTypes, fits } from "./category-types.ts";
import { loadBudgetFacts } from "./facts.ts";
import {
  SHOWN,
  FilterError,
  filterSql,
  isCalendarDate,
  parseFilter,
  type DateBasis,
  type Filter,
} from "./filters.ts";
import {
  dailySpend,
  exact,
  monthlyCategoryTotals,
  monthTotals,
  unansweredTotals,
} from "./ledger.ts";
import { billHistory, chargeCategory, monthRecurring } from "./recurring.ts";
import {
  PLAIN_REASON,
  questionsFirst,
  reviewCount,
  type ReviewItem,
} from "./review.ts";
import { firstDate, historyFrom, summarizeWithPace } from "./summary.ts";

export const MEASURES = [
  "spending",
  "income",
  "net",
  "count",
  "average",
] as const;
const PERIODS = RANGE_UNITS;
export const DIMENSIONS = [
  "category",
  "group",
  "merchant",
  "account",
  "tag",
  "type",
  ...PERIODS,
] as const;
export const COMPARISONS = ["previous-period", "last-year"] as const;
export const SORTS = ["value-desc", "value-asc", "label"] as const;
export const UNITS = PERIODS;

export type Measure = (typeof MEASURES)[number];
export type Dimension = (typeof DIMENSIONS)[number];
type Period = RangeUnit;
export type { DateRange };

type Scope = {
  range: DateRange;
  date: DateBasis;
  filter: Filter;
  includeExcluded: boolean;
  /**
   * Set for a range said in days or weeks: how many days back it is compared
   * with. "The last 10 days" goes back 10, whatever day it starts on.
   */
  daysBack?: number;
};
export type Query = Scope & {
  measure: Measure;
  groupBy: Dimension[];
  compare?: (typeof COMPARISONS)[number];
  sort: (typeof SORTS)[number];
  limit?: number;
};

export type Group = {
  /** An id, a merchant, a type or a period's first day, month or year. */
  key: string | null;
  label: string;
  /** Everything past the limit, together. */
  other?: true;
  value: number;
  previous?: number;
  groups?: Group[];
};

export type QueryResult = {
  kind: "query";
  measure: Measure;
  date: DateBasis;
  range: DateRange;
  previousRange?: DateRange;
  groupBy: Dimension[];
  total: number;
  previousTotal?: number;
  groups: Group[];
  /** A transaction with two tags is in both, so groups can pass the total. */
  rowsCountTwice: boolean;
  foreignCount: number;
};

export type FlowNode = {
  id: string;
  kind: "income" | "total" | "group" | "category" | "left" | "shortfall";
  label: string;
  key: string | null;
  cents: number;
};
export type FlowLink = { source: string; target: string; cents: number };
export type CashFlow = {
  kind: "cash-flow";
  date: DateBasis;
  range: DateRange;
  incomeCents: number;
  spendingCents: number;
  leftCents: number;
  /** The same totals over the period before, when asked for. */
  previous?: { range: DateRange; incomeCents: number; spendingCents: number };
  /** The day the ledger starts: earlier dates have nothing to compare. */
  firstDate: string | null;
  nodes: FlowNode[];
  links: FlowLink[];
  unpaired: { outCents: number; inCents: number };
  foreignCount: number;
};

export type Overview = {
  kind: "overview";
  today: string;
  summary: MonthSummary;
  pace: {
    day: number;
    spentCents: number | null;
    ceilingCents: number | null;
  }[];
  /** Month-end spending on the same basis as the pace chart; `months` is what it is judged by. */
  projection: { totalCents: number; months: string[] } | null;
  reviewCount: number;
  budgets: {
    categoryId: string;
    name: string;
    effectiveCents: number;
    netSpendCents: number;
    /** Bills to come less paybacks expected. */
    expectedCents: number;
    /** After what is still expected. */
    remainingCents: number;
  }[];
  bills: {
    id: string;
    /** Empty for a charge somebody scheduled that is not a bill's. */
    recurringId: string;
    name: string;
    dueDate: string;
    amountCents: number;
    status: "expected" | "overdue";
    /** The bill's own, or its latest charge's. */
    categoryId: string | null;
    /** A charge somebody scheduled, not a bill's own estimate. */
    scheduled: boolean;
  }[];
  /** Scheduled charges that never reached the bank, oldest first. */
  missedCharges: {
    id: string;
    merchant: string;
    amountCents: number;
    dueDate: string;
    daysLate: number;
    /** Transactions that might be it. */
    possibleCount: number;
  }[];
  net: { incomeCents: number; spendingCents: number; netCents: number };
};

/** A row to review, with what one tap would file it under. */
export type OverviewReview = ReviewItem & {
  /** Null for a question, and for a row that needs more than a category. */
  suggestedCategoryId: string | null;
};

/** Everything the first page draws, so that it asks once. */
export type OverviewPage = Omit<Overview, "kind"> & {
  pending: {
    count: number;
    chargesCents: number;
    creditsCents: number;
    foreignCount: number;
  };
  /** False on a new install: nothing is linked or entered yet. */
  hasAccounts: boolean;
  review: OverviewReview[];
  unusual: UnusualItem[];
  /** The categories the parts above name. */
  categories: {
    id: string;
    name: string;
    emoji: string;
    colour: string | null;
    type: "regular" | "income" | "transfer";
  }[];
};

export type UnusualItem = {
  rule: "large-charge" | "new-recurring" | "price-rise" | "category-high";
  why: string;
  date: string;
  amountCents: number;
  usualCents: number | null;
  transactionId: string | null;
  recurringId: string | null;
  categoryId: string | null;
};
export type Unusual = { kind: "unusual"; items: UnusualItem[] };

export type AnalyticsResult = QueryResult | CashFlow | Overview | Unusual;

/** Parses one request and answers it from a single snapshot. */
export function analyze(
  db: Db,
  input: unknown,
  today: string,
): AnalyticsResult {
  const raw = record(input, "request");
  const read = <T>(fn: () => T) => db.transaction(fn)();
  switch (raw.kind) {
    case "query": {
      const query = parseQuery(raw, today);
      return read(() => runQuery(db, query));
    }
    case "cash-flow": {
      known(raw, [
        "kind",
        "range",
        "date",
        "filters",
        "includeExcluded",
        "compare",
      ]);
      const scope = parseScope(raw, today, "cash");
      const compare = parseCompare(raw.compare, scope.range);
      return read(() => cashFlow(db, scope, compare));
    }
    case "overview":
      known(raw, ["kind"]);
      return read(() => overview(db, today));
    case "unusual":
      known(raw, ["kind"]);
      return read(() => unusual(db, today));
    default:
      throw new FilterError(
        "kind",
        "Enter query, cash-flow, overview or unusual.",
      );
  }
}

// ---- Validation

const MAX_LAST = { day: 3660, week: 520, month: 600, year: 50 };
const MAX_PERIODS = 5000;
const MAX_CELLS = 50_000;

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new FilterError(field, "Enter a valid request.");
  return value as Record<string, unknown>;
}

function known(raw: Record<string, unknown>, names: readonly string[]) {
  for (const key of Object.keys(raw))
    if (!names.includes(key) && raw[key] !== undefined)
      throw new FilterError(key, "Unknown field.");
}

function oneOf<T extends string>(
  value: unknown,
  list: readonly T[],
  field: string,
): T {
  if (!list.includes(value as T))
    throw new FilterError(field, `Enter one of: ${list.join(", ")}.`);
  return value as T;
}

function parseRange(value: unknown, today: string): DateRange {
  const raw = record(value, "range");
  if (raw.last !== undefined || raw.unit !== undefined) {
    known(raw, ["last", "unit", "until"]);
    const unit = oneOf(raw.unit, UNITS, "range.unit");
    const last = raw.last as number;
    if (!Number.isInteger(last) || last < 1 || last > MAX_LAST[unit])
      throw new FilterError(
        "range.last",
        `Enter a whole number from 1 to ${MAX_LAST[unit]}.`,
      );
    const until =
      raw.until === undefined
        ? undefined
        : oneOf(raw.until, ["end", "today", "last"], "range.until");
    return resolveRange({ last, unit, until }, today);
  }
  known(raw, ["from", "to"]);
  const day = (name: "from" | "to") => {
    const text = raw[name];
    if (
      typeof text !== "string" ||
      !isCalendarDate(text) ||
      text < "1900-01-01" ||
      text > "2999-12-31"
    )
      throw new FilterError(`range.${name}`, "Enter a real calendar date.");
    return text;
  };
  const range = { from: day("from"), to: day("to") };
  if (range.from > range.to)
    throw new FilterError(
      "range.from",
      "The start date must be on or before the end.",
    );
  return range;
}

const daysBack = ({ last = 0, unit }: Partial<RelativeRange>) =>
  unit === "day" ? last : unit === "week" ? 7 * last : undefined;

function parseScope(
  raw: Record<string, unknown>,
  today: string,
  basis: DateBasis,
): Scope {
  const filter = parseFilter(raw.filters);
  if (filter.from !== undefined || filter.to !== undefined || filter.date)
    throw new FilterError("filters", "Use range and date, not from, to.");
  const date =
    raw.date === undefined
      ? basis
      : oneOf(raw.date, ["cash", "budget"], "date");
  if (
    raw.includeExcluded !== undefined &&
    typeof raw.includeExcluded !== "boolean"
  )
    throw new FilterError("includeExcluded", "Enter true or false.");
  return {
    range: parseRange(raw.range, today),
    daysBack: daysBack(raw.range as Partial<RelativeRange>),
    date,
    filter: { ...filter, date },
    // Asking for excluded rows by filter includes them unless opted out.
    includeExcluded:
      raw.includeExcluded === undefined
        ? filter.excluded === true || filter.notExcluded === false
        : raw.includeExcluded,
  };
}

function parseCompare(value: unknown, range: DateRange) {
  const compare =
    value === undefined ? undefined : oneOf(value, COMPARISONS, "compare");
  if (compare === "last-year" && range.to >= shift(range.from, { months: 12 }))
    throw new FilterError(
      "compare",
      "Compare with last year needs a range of a year or less.",
    );
  return compare;
}

export function parseQuery(input: unknown, today: string): Query {
  const raw = record(input, "request");
  known(raw, [
    "kind",
    "measure",
    "range",
    "date",
    "filters",
    "groupBy",
    "compare",
    "sort",
    "limit",
    "includeExcluded",
  ]);
  const measure = oneOf(raw.measure, MEASURES, "measure");
  const list = raw.groupBy ?? [];
  if (!Array.isArray(list) || list.length > 2)
    throw new FilterError("groupBy", "Group by at most two things.");
  const groupBy = list.map((d) => oneOf(d, DIMENSIONS, "groupBy"));
  if (groupBy.length === 2 && groupBy[0] === groupBy[1])
    throw new FilterError("groupBy", "Group by two different things.");
  if (
    measure === "average" &&
    (groupBy.includes("day") || groupBy.includes("week"))
  )
    throw new FilterError("groupBy", "A monthly average needs whole months.");
  const scope = parseScope(raw, today, "budget");
  if (measure === "average") {
    // Months that have not started would drag the average down.
    const end = monthEnd(monthOf(today));
    if (scope.range.from > end)
      throw new FilterError("range.from", "That range has not started.");
    if (scope.range.to > end) scope.range = { ...scope.range, to: end };
  }
  const compare = parseCompare(raw.compare, scope.range);
  const limit = raw.limit as number | undefined;
  if (limit !== undefined) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw new FilterError("limit", "Enter a whole number from 1 to 1000.");
    if (!groupBy.some((d) => !isPeriod(d)))
      throw new FilterError("limit", "A limit needs a group that is no date.");
  }
  return {
    ...scope,
    measure,
    groupBy,
    compare,
    sort:
      raw.sort === undefined ? "value-desc" : oneOf(raw.sort, SORTS, "sort"),
    limit,
  };
}

// ---- Dates

const isPeriod = (d: Dimension): d is Period =>
  (PERIODS as readonly string[]).includes(d);

type Shift = { months: number } | { days: number };

/** The date moved on, keeping to the end of a shorter month. */
function shift(date: string, by: Shift): string {
  if ("days" in by) return addDays(date, by.days);
  const month = addMonths(date.slice(0, 7), by.months);
  const day = Math.min(Number(date.slice(8)), daysInMonth(month));
  return `${month}-${String(day).padStart(2, "0")}`;
}

/**
 * The range before. One that starts on the first of a month moves by whole
 * months, so a month so far meets the same days of the last one, rent included.
 */
function comparedRange(query: Pick<Query, "range" | "compare" | "daysBack">) {
  const { from, to } = query.range;
  const monthly = !query.daysBack && from.endsWith("-01");
  const whole = monthly && to === monthEnd(to.slice(0, 7));
  const by: Shift =
    query.compare === "last-year"
      ? { months: -12 }
      : monthly
        ? {
            months: -(
              (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
              Number(to.slice(5, 7)) -
              Number(from.slice(5, 7)) +
              1
            ),
          }
        : { days: -(query.daysBack ?? daysBetween(from, to) + 1) };
  const range = {
    from: shift(from, by),
    to: whole ? monthEnd(shift(to, by).slice(0, 7)) : shift(to, by),
  };
  // What moves a date of that range onto the current one.
  const forward = "days" in by ? `+${-by.days} days` : `+${-by.months} months`;
  return { range, forward };
}

function periodsOf(period: Period, { from, to }: DateRange): string[] {
  const keys: string[] = [];
  const push = (key: string) => {
    if (keys.push(key) > MAX_PERIODS)
      throw new FilterError(
        "groupBy",
        "That makes too many periods. Choose a longer period.",
      );
  };
  if (period === "day") for (let d = from; d <= to; d = addDays(d, 1)) push(d);
  else if (period === "week")
    for (let d = weekOf(from); d <= to; d = addDays(d, 7)) push(d);
  else if (period === "month")
    for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonths(m, 1))
      push(m);
  else
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++)
      push(String(y));
  return keys;
}

// ---- The ledger scan

/** The only column names a request can reach, by dimension. */
const COLUMNS: Record<Exclude<Dimension, Period>, string> = {
  category: "l.category_id",
  group: "l.group_id",
  merchant: "l.merchant",
  account: "l.account_id",
  tag: "tg.tags",
  type: "l.type",
};
const BUCKETS: Record<Period, (day: string) => string> = {
  day: (d) => d,
  week: (d) => `date(${d},'-'||((strftime('%w',${d})+6)%7)||' days')`,
  month: (d) => `substr(${d},1,7)`,
  year: (d) => `substr(${d},1,4)`,
};
const WHICH_LINES: Record<Measure, string> = {
  spending: "l.type IS 'regular'",
  average: "l.type IS 'regular'",
  income: "l.type IS 'income'",
  net: "l.type IN ('regular','income')",
  count: "1=1",
};

type Cell = {
  k0: string | null;
  k1: string | null;
  previous: bigint;
  foreign: bigint;
  /** Set where a transaction may be in several cells, to count it once. */
  id: string | null;
  n: bigint;
  cents: bigint;
};

/** One pass over the lines of the range and, with `compare`, the one before. */
function scan(db: Db, query: Query) {
  const { range, date, filter, measure, groupBy } = query;
  const column = date === "budget" ? "l.budget_date" : "l.cash_date";
  const before = query.compare ? comparedRange(query) : undefined;
  const params: (string | number)[] = [];
  const keys = [0, 1].map((i) => {
    const dimension = groupBy[i];
    if (dimension === undefined) return "NULL";
    if (!isPeriod(dimension)) return COLUMNS[dimension];
    let day = column;
    if (before) {
      // The forward shift is clamped into range so leap-day shifts never drop.
      day = `CASE WHEN ${column}<? THEN min(?,max(?,date(${column},?,'floor'))) ELSE ${column} END`;
      const times = BUCKETS[dimension]("\0").split("\0").length - 1;
      for (let n = 0; n < times; n++)
        params.push(range.from, range.to, range.from, before.forward);
    }
    return BUCKETS[dimension](day);
  });
  if (before) params.push(range.from);
  const once =
    measure === "count"
      ? ` WHEN l.split_id IS NOT NULL OR l.transaction_id IN
 (SELECT id FROM transactions WHERE spread_months>1) THEN l.transaction_id`
      : "";
  const where = filterSql(filter);
  const dates = [range, ...(before ? [before.range] : [])];
  const tags = groupBy.includes("tag")
    ? ` LEFT JOIN (SELECT transaction_id, group_concat(tag_id) tags
 FROM transaction_tags WHERE deleted_at IS NULL GROUP BY transaction_id) tg
 ON tg.transaction_id=l.transaction_id`
    : "";
  return db
    .prepare(
      `SELECT ${keys[0]} k0, ${keys[1]} k1, ${before ? `${column}<?` : "0"} previous,
 l.is_foreign "foreign",
 CASE WHEN l.is_foreign THEN l.transaction_id${once} END id,
 count(*) n, sum(l.amount_cents) cents
 FROM v_ledger_lines l${tags}
 WHERE (${dates.map(() => `${column} BETWEEN ? AND ?`).join(" OR ")})
 AND ${measure === "count" ? "" : "l.pending=0 AND "}${WHICH_LINES[measure]}${query.includeExcluded ? "" : " AND l.excluded=0"}
 AND ${where.sql}
 GROUP BY 1,2,3,4,5`,
    )
    .safeIntegers()
    .all(
      ...params,
      ...dates.flatMap((r) => [r.from, r.to]),
      ...where.params,
    ) as Cell[];
}

// ---- Folding cells into groups

const OTHER = Symbol("other");
type Key = string | null | typeof OTHER;
type Sum = { cents: number; n: number; ids: Set<string> };
type Node = { now: Sum; was: Sum; children: Map<Key, Node> };

const sum = (): Sum => ({ cents: 0, n: 0, ids: new Set() });
const node = (): Node => ({ now: sum(), was: sum(), children: new Map() });

function child(parent: Node, key: Key) {
  let found = parent.children.get(key);
  if (!found) parent.children.set(key, (found = node()));
  return found;
}

function add(to: Node, cell: Cell) {
  const into = cell.previous ? to.was : to.now;
  into.cents = total([into.cents, exact(cell.cents)]);
  if (cell.id === null) into.n += Number(cell.n);
  else into.ids.add(cell.id);
}

function keysOf(dimension: Dimension, raw: string | null): (string | null)[] {
  return dimension === "tag" && raw !== null ? raw.split(",") : [raw];
}

/** How many months of the range a group covers. */
function months(dimension: Dimension[], keys: Key[], range: DateRange) {
  let from = range.from.slice(0, 7);
  let to = range.to.slice(0, 7);
  keys.forEach((key, i) => {
    if (typeof key !== "string") return;
    if (dimension[i] === "month") from = to = key;
    if (dimension[i] === "year") {
      if (`${key}-01` > from) from = `${key}-01`;
      if (`${key}-12` < to) to = `${key}-12`;
    }
  });
  return (
    (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
    Number(to.slice(5)) -
    Number(from.slice(5)) +
    1
  );
}

function valueOf(measure: Measure, s: Sum, monthCount: number) {
  if (measure === "count") return s.n + s.ids.size;
  if (measure === "income" || measure === "net") return s.cents;
  // Rounded down, as the month summary's average is.
  return measure === "average"
    ? Math.floor(negate(s.cents) / monthCount)
    : negate(s.cents);
}

function labels(db: Db, dimension: Dimension) {
  const table = {
    category: "SELECT id, name FROM categories",
    group: "SELECT id, name FROM category_groups",
    account: "SELECT id, coalesce(user_name, name, kind) FROM accounts",
    tag: "SELECT id, name FROM tags",
  };
  const none: Partial<Record<Dimension, string>> = {
    category: "Uncategorized",
    group: "Uncategorized",
    tag: "Untagged",
    type: "No type",
  };
  const names = new Map<string, string>(
    dimension in table
      ? (db
          .prepare(table[dimension as keyof typeof table])
          .raw()
          .all() as [string, string][])
      : [],
  );
  return (key: Key) =>
    key === OTHER
      ? "Other"
      : key === null
        ? (none[dimension] ?? "None")
        : (names.get(key) ?? key);
}

export function runQuery(db: Db, query: Query): QueryResult {
  const { measure, groupBy, range } = query;
  const periods = groupBy.map((d) =>
    isPeriod(d) ? periodsOf(d, range) : undefined,
  );
  const before = query.compare ? comparedRange(query) : undefined;
  const cells = scan(db, query);
  const foreign = new Set(
    cells.filter((c) => c.foreign && !c.previous).map((c) => c.id),
  );
  const counted = cells
    .filter((c) => !c.foreign)
    .map((c) => ({
      cell: c,
      keys: groupBy.map((d, i): Key[] => keysOf(d, i ? c.k1 : c.k0)),
    }));

  // The limit keeps the first keys of the first group that is not a date.
  const limited = groupBy.findIndex((d) => !isPeriod(d));
  const names = groupBy.map((d) => labels(db, d));
  let cellCount = 0;
  if (query.limit !== undefined) {
    const ranking = node();
    for (const row of counted)
      for (const key of row.keys[limited]!) add(child(ranking, key), row.cell);
    // Ranked over the whole range; the groups below are not built yet.
    const kept = new Set<Key>(
      rank(ranking, names[limited]!, (s) =>
        valueOf(measure, s, measure === "average" ? months([], [], range) : 1),
      ).slice(0, query.limit),
    );
    for (const row of counted)
      row.keys[limited] = [
        ...new Set(
          row.keys[limited]!.map((k): Key => (kept.has(k) ? k : OTHER)),
        ),
      ];
  }

  const root = node();
  for (const { cell, keys } of counted) {
    add(root, cell);
    for (const first of keys[0] ?? []) {
      const top = child(root, first);
      add(top, cell);
      for (const second of keys[1] ?? []) add(child(top, second), cell);
    }
  }

  function ordered(parent: Node, depth: number, path: Key[]): Group[] {
    const name = names[depth]!;
    const keys: Key[] = periods[depth] ?? [...parent.children.keys()];
    cellCount += keys.length;
    if (cellCount > MAX_CELLS)
      throw new FilterError(
        "limit",
        "That makes too many groups. Use a limit or a longer period.",
      );
    const empty = node();
    const groups = keys.map((key) => {
      const at = parent.children.get(key) ?? empty;
      const here: Key[] = [...path, key];
      const count = measure === "average" ? months(groupBy, here, range) : 1;
      const previousCount =
        measure === "average" && before
          ? months(
              groupBy,
              here,
              groupBy.slice(0, depth + 1).some(isPeriod) ? range : before.range,
            )
          : 1;
      const group: Group = {
        key: key === OTHER ? null : key,
        label: name(key),
        value: valueOf(measure, at.now, count),
      };
      if (key === OTHER) group.other = true;
      if (before) group.previous = valueOf(measure, at.was, previousCount);
      if (depth + 1 < groupBy.length)
        group.groups = ordered(at, depth + 1, here);
      return group;
    });
    if (periods[depth]) return groups;
    return groups.sort(
      (a, b) => Number(a.other ?? 0) - Number(b.other ?? 0) || compare(a, b),
    );
  }

  function compare(
    a: { key: string | null; label: string; value: number },
    b: { key: string | null; label: string; value: number },
  ) {
    const direction = query.sort === "value-asc" ? 1 : -1;
    return (
      (query.sort === "label" ? 0 : direction * (a.value - b.value)) ||
      a.label.localeCompare(b.label) ||
      String(a.key).localeCompare(String(b.key))
    );
  }

  /** A node's keys in the order the request sorts by. */
  function rank(
    parent: Node,
    name: (key: Key) => string,
    value: (s: Sum) => number,
  ) {
    return [...parent.children]
      .map(([key, at]) => ({
        key: key as string | null,
        label: name(key),
        value: value(at.now),
      }))
      .sort(compare)
      .map((g) => g.key);
  }

  const count = measure === "average" ? months([], [], range) : 1;
  const result: QueryResult = {
    kind: "query",
    measure,
    date: query.date,
    range,
    groupBy,
    total: valueOf(measure, root.now, count),
    groups: groupBy.length ? ordered(root, 0, []) : [],
    rowsCountTwice: groupBy.includes("tag"),
    foreignCount: foreign.size,
  };
  if (before) {
    result.previousRange = before.range;
    result.previousTotal = valueOf(
      measure,
      root.was,
      measure === "average" ? months([], [], before.range) : 1,
    );
  }
  return result;
}

// ---- Cash flow

/** Income and net spend of each category, from the same scan as a query. */
function flows(db: Db, scope: Scope) {
  return runQuery(db, {
    ...scope,
    measure: "net",
    groupBy: ["type", "category"],
    sort: "label",
  });
}

function incomeAndSpending(result: QueryResult) {
  const of = (type: string) => result.groups.find((g) => g.key === type);
  return {
    incomeCents: of("income")?.value ?? 0,
    spendingCents: negate(of("regular")?.value ?? 0),
    income: of("income")?.groups ?? [],
    spending: (of("regular")?.groups ?? []).map((g) => ({
      ...g,
      value: negate(g.value),
    })),
  };
}

export function cashFlow(
  db: Db,
  scope: Scope,
  compare?: Query["compare"],
): CashFlow {
  const result = flows(db, scope);
  const { incomeCents, spendingCents, income, spending } =
    incomeAndSpending(result);
  const nodes: FlowNode[] = [];
  const links: FlowLink[] = [];
  const hub = "total";
  const addNode = (
    id: string,
    kind: FlowNode["kind"],
    label: string,
    key: string | null,
    cents: number,
  ) => nodes.push({ id, kind, label, key, cents });
  /** Money moves from `source`; a negative amount moves the other way. */
  const link = (source: string, target: string, cents: number) => {
    if (cents > 0) links.push({ source, target, cents });
    else if (cents < 0)
      links.push({ source: target, target: source, cents: negate(cents) });
  };

  for (const g of income) {
    if (!g.value) continue;
    const id = `income:${g.key ?? "none"}`;
    addNode(id, "income", g.label, g.key, Math.abs(g.value));
    link(id, hub, g.value);
  }
  const groupOf = new Map(
    db.prepare("SELECT id, group_id FROM categories").raw().all() as [
      string,
      string,
    ][],
  );
  const groupName = labels(db, "group");
  const byGroup = new Map<string | null, Group[]>();
  for (const g of spending) {
    if (!g.value) continue;
    const group = g.key === null ? null : groupOf.get(g.key)!;
    const list = byGroup.get(group) ?? [];
    list.push(g);
    byGroup.set(group, list);
  }
  for (const [group, list] of byGroup) {
    const id = `group:${group ?? "none"}`;
    const net = total(list.map((g) => g.value));
    // What passes through: a refunding category feeds its group's others.
    const through = total(list.map((g) => Math.max(g.value, 0)));
    const back = total(list.map((g) => Math.max(negate(g.value), 0)));
    addNode(id, "group", groupName(group), group, Math.max(through, back));
    link(hub, id, net);
    for (const g of list) {
      const category = `category:${g.key ?? "none"}`;
      addNode(category, "category", g.label, g.key, Math.abs(g.value));
      link(id, category, g.value);
    }
  }
  const left = total([incomeCents, -spendingCents]);
  if (left > 0) {
    addNode("left", "left", "Left over", null, left);
    link(hub, "left", left);
  }
  if (left < 0) {
    addNode("shortfall", "shortfall", "From savings", null, negate(left));
    link("shortfall", hub, negate(left));
  }
  const into = total(links.filter((l) => l.target === hub).map((l) => l.cents));
  if (into > 0) addNode(hub, "total", "Money in", null, into);

  const before = compare && comparedRange({ ...scope, compare }).range;
  const then =
    before && incomeAndSpending(flows(db, { ...scope, range: before }));
  const column = scope.date === "budget" ? "l.budget_date" : "l.cash_date";
  const where = filterSql(scope.filter);
  return {
    kind: "cash-flow",
    date: scope.date,
    range: scope.range,
    incomeCents,
    spendingCents,
    leftCents: left,
    ...(then && {
      previous: {
        range: before,
        incomeCents: then.incomeCents,
        spendingCents: then.spendingCents,
      },
    }),
    firstDate: firstDate(db) ?? null,
    nodes,
    links,
    unpaired: unansweredTotals(db, {
      sql: `${column} BETWEEN ? AND ? AND ${where.sql}`,
      params: [scope.range.from, scope.range.to, ...where.params],
    }),
    foreignCount: result.foreignCount,
  };
}

// ---- Overview

/**
 * Project the chart using its own spending basis and comparison months.
 * With a budget, use three months excluding bills. Without history, use this
 * month's own days, once there is a week of them.
 */
function projection(
  db: Db,
  today: string,
  now: {
    month: string;
    day: number;
    daysInMonth: number;
    spent: number;
    compared: number;
    mode: "budget" | "no-budget";
    averageMonths: string[];
  },
): Overview["projection"] {
  const left = now.daysInMonth - now.day;
  if (left <= 0) return null;
  const inclusive = now.mode === "no-budget";
  const months = inclusive
    ? now.averageMonths
    : completeMonths(db, now.month, today);
  if (!months.length && now.day < 7) return null;
  const spent = !months.length
    ? now.spent
    : inclusive
      ? now.compared
      : total(
          months.map(
            (m) => monthTotals(db, m, monthEnd(m)).nonRecurringSpendCents,
          ),
        );
  const days = months.length
    ? total(months.map((m) => Number(monthEnd(m).slice(8))))
    : now.day;
  const more = Math.floor((Math.max(0, spent) * left) / days);
  return { totalCents: total([now.spent, more]), months };
}

export function overview(db: Db, today: string): Overview {
  const month = monthOf(today);
  const { summary, paceAt, compared } = summarizeWithPace(db, {
    asOf: today,
    month,
  });
  const daily = dailySpend(db, month, summary.mode === "no-budget");
  let spent = 0;
  const pace = Array.from({ length: summary.daysInMonth }, (_, i) => {
    const day = i + 1;
    if (day <= summary.day)
      spent = total([
        spent,
        daily.get(`${month}-${String(day).padStart(2, "0")}`) ?? 0,
      ]);
    return {
      day,
      spentCents: day <= summary.day ? spent : null,
      ceilingCents: paceAt(day),
    };
  });
  const name = labels(db, "category");
  const budgets = summary.categories
    .filter((c) => {
      if (!c.budgeted && c.rolloverInCents === 0) return false;
      const settled = c.netSpendCents + Math.min(0, c.expectedCents);
      if (c.netSpendCents + c.expectedCents > c.effectiveCents)
        return c.netSpendCents > 0 || c.expectedCents > 0;
      // A bill that takes what was planned for it is no pressure.
      return (
        c.netSpendCents > c.recurringSpentCents &&
        settled > 0 &&
        settled * 5 >= c.effectiveCents * 4
      );
    })
    .map((c) => ({
      categoryId: c.categoryId,
      name: name(c.categoryId),
      effectiveCents: c.effectiveCents,
      netSpendCents: c.netSpendCents,
      expectedCents: c.expectedCents,
      remainingCents: total([
        c.effectiveCents,
        -c.netSpendCents,
        -c.expectedCents,
      ]),
    }))
    .sort(
      (a, b) =>
        a.remainingCents - b.remainingCents || a.name.localeCompare(b.name),
    );
  const recurring = monthRecurring(db, month, today);
  const net = incomeAndSpending(
    flows(db, {
      range: { from: `${month}-01`, to: monthEnd(month) },
      date: "cash",
      filter: { date: "cash" },
      includeExcluded: false,
    }),
  );
  return {
    kind: "overview",
    today,
    summary,
    pace,
    projection: projection(db, today, { ...summary, spent, compared }),
    reviewCount: reviewCount(db),
    budgets: summary.mode === "budget" ? budgets : [],
    // Pay is on its way in, and is no bill. A share expected back is part of one.
    bills: [
      ...[...recurring.overdue, ...recurring.upcoming]
        .filter((o) => !o.income)
        .map((o) => ({
          id: o.id,
          recurringId: o.recurringId,
          name: o.name,
          dueDate: o.dueDate,
          amountCents: o.amountCents,
          status: o.status as "expected" | "overdue",
          categoryId: o.categoryId ?? chargeCategory(db, o.recurringId),
          scheduled: false,
        })),
      ...recurring.scheduled
        .filter(
          (c) =>
            c.state !== "matched" && monthOf(c.dueDate) >= addMonths(month, -1),
        )
        .map((c) => ({
          id: c.id,
          recurringId: "",
          name: c.merchant,
          dueDate: c.dueDate,
          amountCents: c.amountCents,
          status: (c.dueDate < today ? "overdue" : "expected") as
            "expected" | "overdue",
          categoryId:
            c.categoryId ??
            (c.recurringId ? chargeCategory(db, c.recurringId) : null),
          scheduled: true,
        })),
    ].sort(
      (a, b) =>
        a.dueDate.localeCompare(b.dueDate) || a.name.localeCompare(b.name),
    ),
    missedCharges: recurring.scheduled
      .filter((c) => c.state === "missed")
      .map((c) => ({
        id: c.id,
        merchant: c.merchant,
        amountCents: c.amountCents,
        dueDate: c.dueDate,
        daysLate: c.daysLate ?? 0,
        possibleCount: c.possible.length,
      })),
    net: {
      incomeCents: net.incomeCents,
      spendingCents: net.spendingCents,
      netCents: total([net.incomeCents, -net.spendingCents]),
    },
  };
}

// Sum the bank amounts once, even for split and spread purchases.
function pendingTotals(db: Db) {
  const row = db
    .prepare(
      `SELECT count(*) n, count(*) FILTER (WHERE a.currency<>'USD') overseas,
 -sum(t.amount_cents) FILTER (WHERE a.currency='USD' AND t.amount_cents<0) charges,
 sum(t.amount_cents) FILTER (WHERE a.currency='USD' AND t.amount_cents>0) credits
 FROM transactions t JOIN accounts a ON a.id=t.account_id WHERE t.pending=1 AND ${SHOWN}`,
    )
    .safeIntegers()
    .get() as Record<string, bigint | null>;
  return {
    count: exact(row.n),
    chargesCents: exact(row.charges),
    creditsCents: exact(row.credits),
    foreignCount: exact(row.overseas),
  };
}

const REVIEW_ROWS = 8;
const UNUSUAL_ROWS = 3;

/** One read of everything the Overview page shows. */
export function overviewPage(db: Db, today: string): OverviewPage {
  return db.transaction(() => {
    const { kind: _kind, ...month } = overview(db, today);
    const types = categoryTypes(db);
    const review = questionsFirst(db, REVIEW_ROWS).map((item) => ({
      ...item,
      suggestedCategoryId:
        item.question || item.why.some((why) => why !== PLAIN_REASON)
          ? null
          : ([
              item.suggestion?.categoryId,
              item.categoryId,
              ...item.likelyCategories.map((c) => c.id),
            ].find((id) => id && fits(types, id, item.type)) ?? null),
    }));
    const odd = unusual(db, today).items.slice(0, UNUSUAL_ROWS);
    const ids = new Set([
      ...month.budgets.map((b) => b.categoryId),
      ...month.bills.map((b) => b.categoryId),
      ...odd.map((i) => i.categoryId),
      ...review.flatMap((r) => [
        r.categoryId,
        r.suggestedCategoryId,
        r.guess?.categoryId,
      ]),
    ]);
    const categories = db
      .prepare(
        `SELECT c.id, c.name, coalesce(c.emoji, g.emoji, '🏷️') AS emoji,
 coalesce(c.colour, g.colour) AS colour, g.type
 FROM categories c JOIN category_groups g ON g.id=c.group_id
 WHERE c.id IN (SELECT value FROM json_each(?)) ORDER BY c.name, c.id`,
      )
      .all(
        JSON.stringify([...ids].filter(Boolean)),
      ) as OverviewPage["categories"];
    return {
      ...month,
      pending: pendingTotals(db),
      hasAccounts: Boolean(
        db
          .prepare("SELECT 1 FROM accounts WHERE deleted_at IS NULL LIMIT 1")
          .get(),
      ),
      review,
      unusual: odd,
      categories,
    };
  })();
}

// ---- Unusual spending

/** A charge is large at three times the usual and at least this much more. */
const LARGE_TIMES = 3;
/** A category is high at one and a half times its average, and this much more. */
const HIGH_TIMES = 1.5;
const AT_LEAST_CENTS = 5000;

const dollars = (cents: number) =>
  `$${Math.floor(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;

const monthDay = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "long",
  day: "numeric",
});
const dayName = (date: string) =>
  monthDay.format(new Date(`${date}T00:00:00Z`));

type Charge = { id: string; merchant: string; date: string; cents: number };

function largeCharges(db: Db, today: string): UnusualItem[] {
  const since = addDays(today, -29);
  // One pass over the recent charges and the half year they are judged by.
  const charges = db
    .prepare(
      `SELECT transaction_id id, merchant, cash_date date, -sum(amount_cents) cents
 FROM v_ledger_lines WHERE counts_as_spending=1 AND cash_date BETWEEN ? AND ?
 GROUP BY transaction_id HAVING cents>0`,
    )
    .all(addDays(since, -180), today) as Charge[];
  const recent: Charge[] = [];
  const history = new Map<string, number[]>();
  for (const c of charges) {
    if (!c.merchant.trim()) continue;
    if (c.date >= since) {
      recent.push(c);
      continue;
    }
    const list = history.get(c.merchant);
    if (list) list.push(c.cents);
    else history.set(c.merchant, [c.cents]);
  }
  const usual = new Map<string, number>();
  for (const [merchant, list] of history)
    if (list.length >= 3) {
      list.sort((a, b) => a - b);
      const mid = Math.floor(list.length / 2);
      usual.set(
        merchant,
        list.length % 2
          ? list[mid]!
          : Math.round((list[mid - 1]! + list[mid]!) / 2),
      );
    }
  return recent.flatMap((c) => {
    const median = usual.get(c.merchant);
    if (
      median === undefined ||
      c.cents < median * LARGE_TIMES ||
      c.cents - median < AT_LEAST_CENTS
    )
      return [];
    return [
      {
        rule: "large-charge" as const,
        why: `${dollars(c.cents)} at ${c.merchant}, where a charge is usually about ${dollars(median)}.`,
        date: c.date,
        amountCents: c.cents,
        usualCents: median,
        transactionId: c.id,
        recurringId: null,
        categoryId: null,
      },
    ];
  });
}

const CYCLE_DAYS: Record<string, number> = {
  weekly: 10,
  biweekly: 18,
  semimonthly: 20,
  monthly: 35,
  quarterly: 100,
  yearly: 370,
};

function billChanges(db: Db, today: string): UnusualItem[] {
  const since = addDays(today, -89);
  const historyStart = historyFrom(db, loadBudgetFacts(db));
  const items: UnusualItem[] = [];
  const none = { transactionId: null, categoryId: null };
  for (const bill of billHistory(db, today)) {
    const cycle = CYCLE_DAYS[bill.interval ?? "monthly"] ?? 35;
    if (
      bill.first &&
      bill.first.date >= since &&
      (!historyStart || bill.first.date > addDays(historyStart, cycle))
    ) {
      const cents = negate(bill.first.amountCents);
      if (cents > 0)
        items.push({
          rule: "new-recurring",
          why: `${bill.name} is a new recurring charge, first seen on ${dayName(bill.first.date)} at ${dollars(cents)}.`,
          date: bill.first.date,
          amountCents: cents,
          usualCents: null,
          recurringId: bill.id,
          ...none,
        });
    }
    const change = bill.priceChange;
    if (
      change &&
      change.date >= since &&
      change.newAmountCents < change.oldAmountCents
    ) {
      const now = negate(change.newAmountCents);
      const old = negate(change.oldAmountCents);
      if (old > 0 && now > old)
        items.push({
          rule: "price-rise",
          why: `${bill.name} went up from ${dollars(old)} to ${dollars(now)}.`,
          date: change.date,
          amountCents: now,
          usualCents: old,
          recurringId: bill.id,
          ...none,
        });
    }
  }
  return items;
}

function highCategories(db: Db, today: string): UnusualItem[] {
  const month = monthOf(today);
  const prior = completeMonths(db, month, today);
  if (!prior.length) return [];
  const byMonth = monthlyCategoryTotals(db, prior[0]!, month);
  const before = prior.map((m) => byMonth.get(m) ?? new Map());
  const current = byMonth.get(month) ?? new Map();
  const name = labels(db, "category");
  return [...current].flatMap(([id, cents]) => {
    if (id === null) return [];
    const average = Math.floor(
      total(before.map((m) => m.get(id) ?? 0)) / before.length,
    );
    if (
      average <= 0 ||
      cents < average * HIGH_TIMES ||
      cents - average < AT_LEAST_CENTS
    )
      return [];
    return [
      {
        rule: "category-high" as const,
        why: `${name(id)} is at ${dollars(cents)} this month, against ${dollars(average)} in an average month.`,
        date: today,
        amountCents: cents,
        usualCents: average,
        transactionId: null,
        recurringId: null,
        categoryId: id,
      },
    ];
  });
}

export function unusual(db: Db, today: string): Unusual {
  return {
    kind: "unusual",
    items: [
      ...largeCharges(db, today),
      ...billChanges(db, today),
      ...highCategories(db, today),
    ].sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.amountCents - a.amountCents ||
        a.why.localeCompare(b.why),
    ),
  };
}
