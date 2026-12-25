// Shared transaction filters: one validated structure, one SQL translation
// against v_ledger_lines, and one stable text form for URLs and saved views.
import { ftsMatch } from "./search.ts";

export class FilterError extends Error {
  field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

export type DateBasis = "cash" | "budget";
export type TransactionType = "regular" | "income" | "transfer";

export type Filter = {
  search?: string;
  notSearch?: string;
  from?: string;
  to?: string;
  notFrom?: string;
  notTo?: string;
  date?: DateBasis;
  accounts?: string[];
  notAccounts?: string[];
  categories?: Array<string | null>;
  notCategories?: Array<string | null>;
  groups?: string[];
  notGroups?: string[];
  tags?: string[];
  notTags?: string[];
  minAmountCents?: number;
  maxAmountCents?: number;
  notMinAmountCents?: number;
  notMaxAmountCents?: number;
  types?: TransactionType[];
  notTypes?: TransactionType[];
  pending?: boolean;
  notPending?: boolean;
  excluded?: boolean;
  notExcluded?: boolean;
  needsReview?: boolean;
  notNeedsReview?: boolean;
  /** The transfers `unansweredTotals` adds up, marked reviewed or not. */
  unanswered?: boolean;
  notUnanswered?: boolean;
  uncategorized?: boolean;
  notUncategorized?: boolean;
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TYPES = new Set<TransactionType>(["regular", "income", "transfer"]);
const MAX_CENTS = 1_000_000_000_000;
const LIST_CAP = 100;

const TEXT_KEYS = [
  "accounts",
  "categories",
  "date",
  "excluded",
  "from",
  "groups",
  "maxAmount",
  "minAmount",
  "needsReview",
  "not.accounts",
  "not.amount",
  "not.categories",
  "not.dates",
  "not.excluded",
  "not.groups",
  "not.needsReview",
  "not.pending",
  "not.search",
  "not.tags",
  "not.types",
  "not.unanswered",
  "not.uncategorized",
  "pending",
  "search",
  "tags",
  "to",
  "types",
  "unanswered",
  "uncategorized",
] as const;

export function emptyFilter(): Filter {
  return {};
}

export function parseFilter(input: unknown): Filter {
  if (input === undefined || input === null || input === "") return {};
  if (typeof input === "string") return parseFilterText(input);
  if (typeof input !== "object" || Array.isArray(input))
    throw new FilterError("filters", "Enter a valid filter.");
  return validateFilter(input as Record<string, unknown>);
}

export function parseFilterText(text: string): Filter {
  const trimmed = text.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith("{")) {
    try {
      return parseFilter(JSON.parse(trimmed) as unknown);
    } catch (error) {
      if (error instanceof FilterError) throw error;
      throw new FilterError("filters", "Enter a valid filter.");
    }
  }
  const params = new URLSearchParams(trimmed);
  const raw: Record<string, unknown> = {};
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    raw[key] = values.length === 1 ? values[0] : values;
  }
  return validateFilter(raw);
}

export function parseFilterQuery(
  query: Record<string, string | string[] | undefined>,
): Filter {
  if (typeof query.filters === "string" && query.filters)
    return parseFilterText(query.filters);
  const raw: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(query)) {
    if (key === "filters" || key === "cursor" || key === "limit") continue;
    if (value !== undefined) raw[key] = value;
  }
  return validateFilter(raw);
}

/** Canonical query-string form: sorted keys, sorted lists, no empty fields. */
export function filterText(filter: Filter): string {
  const parts: [string, string][] = [];
  const add = (key: string, value: string | undefined) => {
    if (value !== undefined && value !== "") parts.push([key, value]);
  };
  const list = (ids: Array<string | null> | undefined) =>
    ids?.map((id) => id ?? "none").join(",");
  add("accounts", list(filter.accounts));
  add("categories", list(filter.categories));
  add("date", filter.date === "budget" ? "budget" : undefined);
  add("excluded", boolText(filter.excluded));
  add("from", filter.from);
  add("groups", list(filter.groups));
  add(
    "maxAmount",
    filter.maxAmountCents === undefined
      ? undefined
      : String(filter.maxAmountCents),
  );
  add(
    "minAmount",
    filter.minAmountCents === undefined
      ? undefined
      : String(filter.minAmountCents),
  );
  add("needsReview", boolText(filter.needsReview));
  add("not.accounts", list(filter.notAccounts));
  if (
    filter.notMinAmountCents !== undefined ||
    filter.notMaxAmountCents !== undefined
  ) {
    add(
      "not.amount",
      [filter.notMinAmountCents ?? "", filter.notMaxAmountCents ?? ""].join(
        ",",
      ),
    );
  }
  add("not.categories", list(filter.notCategories));
  if (filter.notFrom !== undefined || filter.notTo !== undefined) {
    add("not.dates", [filter.notFrom ?? "", filter.notTo ?? ""].join(","));
  }
  add("not.excluded", boolText(filter.notExcluded));
  add("not.groups", list(filter.notGroups));
  add("not.needsReview", boolText(filter.notNeedsReview));
  add("not.pending", boolText(filter.notPending));
  add("not.search", filter.notSearch);
  add("not.tags", list(filter.notTags));
  add("not.types", filter.notTypes?.join(","));
  add("not.unanswered", boolText(filter.notUnanswered));
  add("not.uncategorized", boolText(filter.notUncategorized));
  add("pending", boolText(filter.pending));
  add("search", filter.search);
  add("tags", list(filter.tags));
  add("to", filter.to);
  add("types", filter.types?.join(","));
  add("unanswered", boolText(filter.unanswered));
  add("uncategorized", boolText(filter.uncategorized));
  parts.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return parts
    .map(([key, value]) => key + "=" + encodeURIComponent(value))
    .join("&");
}

export type FilterSql = { sql: string; params: (string | number)[] };

/** Line-level filters must read v_ledger_lines; the rest can use transactions. */
export function filterNeedsLines(filter: Filter): boolean {
  return Boolean(
    filter.date === "budget" ||
    filter.categories?.length ||
    filter.notCategories?.length ||
    filter.groups?.length ||
    filter.notGroups?.length ||
    filter.excluded !== undefined ||
    filter.notExcluded !== undefined ||
    filter.uncategorized !== undefined ||
    filter.notUncategorized !== undefined,
  );
}

/**
 * Transfers with no pair that nobody has explained. Marking one reviewed only
 * takes it out of To Review; excluding it is an answer.
 */
export const UNANSWERED = `SELECT x.id FROM transactions x JOIN accounts xa ON xa.id=x.account_id
 WHERE x.type_reason='unpaired-transfer' AND x.excluded=0 AND xa.currency='USD'`;

export const VISIBLE = `t.deleted_at IS NULL AND t.voided=0
 AND NOT (t.pending=1 AND EXISTS(
  SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id
  AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0))`;

/** Not dated before the owner's start date, if they set one. */
export const STARTED = `t.date>=coalesce((SELECT start_date FROM settings WHERE deleted_at IS NULL),'')`;

/**
 * What lists, searches and counts show. `VISIBLE` alone also finds the rows
 * before the start date, which a link may still open and matching still reads.
 */
export const SHOWN = `${VISIBLE} AND ${STARTED}`;

/** WHERE fragment for `transactions` aliased as `t`, for filters that do not need lines. */
export function transactionFilterSql(filter: Filter): FilterSql {
  if (filterNeedsLines(filter))
    throw new FilterError("filters", "That filter needs ledger lines.");
  const clauses: string[] = [SHOWN];
  const params: (string | number)[] = [];
  const addSearch = (text: string, negate: boolean) => {
    const { query } = ftsMatch(text);
    if (!query) {
      clauses.push(negate ? "1=1" : "1=0");
      return;
    }
    clauses.push(
      (negate ? "NOT " : "") +
        "t.id IN (SELECT tx.id FROM transaction_search JOIN transactions tx ON tx.rowid=transaction_search.rowid WHERE transaction_search MATCH ?)",
    );
    params.push(query);
  };
  if (filter.search !== undefined) addSearch(filter.search, false);
  if (filter.notSearch !== undefined) addSearch(filter.notSearch, true);
  if (filter.from !== undefined) {
    clauses.push("t.date >= ?");
    params.push(filter.from);
  }
  if (filter.to !== undefined) {
    clauses.push("t.date <= ?");
    params.push(filter.to);
  }
  if (filter.notFrom !== undefined || filter.notTo !== undefined) {
    const inner: string[] = [];
    if (filter.notFrom !== undefined) {
      inner.push("t.date >= ?");
      params.push(filter.notFrom);
    }
    if (filter.notTo !== undefined) {
      inner.push("t.date <= ?");
      params.push(filter.notTo);
    }
    clauses.push("NOT (" + inner.join(" AND ") + ")");
  }
  const inList = (
    values: readonly string[] | undefined,
    column: string,
    negate: boolean,
  ) => {
    if (!values?.length) return;
    const marks = values.map(() => "?").join(",");
    clauses.push(
      negate
        ? "(" + column + " IS NULL OR " + column + " NOT IN (" + marks + "))"
        : column + " IN (" + marks + ")",
    );
    params.push(...values);
  };
  inList(filter.accounts, "t.account_id", false);
  inList(filter.notAccounts, "t.account_id", true);
  inList(filter.types, "t.type", false);
  inList(filter.notTypes, "t.type", true);
  const tags = (values: string[] | undefined, negate: boolean) => {
    if (!values?.length) return;
    clauses.push(
      (negate ? "NOT " : "") +
        "EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id=t.id AND tt.deleted_at IS NULL AND tt.tag_id IN (" +
        values.map(() => "?").join(",") +
        "))",
    );
    params.push(...values);
  };
  tags(filter.tags, false);
  tags(filter.notTags, true);
  const amount = (
    min: number | undefined,
    max: number | undefined,
    negate: boolean,
  ) => {
    if (min === undefined && max === undefined) return;
    const inner: string[] = [];
    if (min !== undefined) {
      inner.push("t.amount_cents >= ?");
      params.push(min);
    }
    if (max !== undefined) {
      inner.push("t.amount_cents <= ?");
      params.push(max);
    }
    clauses.push((negate ? "NOT (" : "(") + inner.join(" AND ") + ")");
  };
  amount(filter.minAmountCents, filter.maxAmountCents, false);
  amount(filter.notMinAmountCents, filter.notMaxAmountCents, true);
  if (filter.pending !== undefined) {
    clauses.push("t.pending = ?");
    params.push(filter.pending ? 1 : 0);
  }
  if (filter.notPending !== undefined) {
    clauses.push("t.pending = ?");
    params.push(filter.notPending ? 0 : 1);
  }
  for (const [value, negate] of [
    [filter.needsReview, false],
    [filter.notNeedsReview, true],
  ] as const)
    if (value !== undefined) {
      clauses.push("(t.needs_review=1 AND t.reviewed=0) = ?");
      params.push(value !== negate ? 1 : 0);
    }
  for (const [value, negate] of [
    [filter.unanswered, false],
    [filter.notUnanswered, true],
  ] as const)
    if (value !== undefined)
      clauses.push(
        `t.id ${value !== negate ? "IN" : "NOT IN"} (${UNANSWERED})`,
      );
  return { sql: clauses.join(" AND "), params };
}

/**
 * WHERE fragment for `v_ledger_lines` aliased as `l`. Callers add their own
 * SELECT. Missing values survive NOT: `NOT category X` keeps uncategorized rows.
 */
export function filterSql(filter: Filter, alias = "l"): FilterSql {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  const col = (name: string) => alias + "." + name;
  const dateCol = filter.date === "budget" ? "budget_date" : "cash_date";

  if (filter.search !== undefined) searchClause(filter.search, false);
  if (filter.notSearch !== undefined) searchClause(filter.notSearch, true);

  if (filter.from !== undefined) {
    clauses.push(col(dateCol) + " >= ?");
    params.push(filter.from);
  }
  if (filter.to !== undefined) {
    clauses.push(col(dateCol) + " <= ?");
    params.push(filter.to);
  }
  if (filter.notFrom !== undefined || filter.notTo !== undefined) {
    const inner: string[] = [];
    if (filter.notFrom !== undefined) {
      inner.push(col(dateCol) + " >= ?");
      params.push(filter.notFrom);
    }
    if (filter.notTo !== undefined) {
      inner.push(col(dateCol) + " <= ?");
      params.push(filter.notTo);
    }
    clauses.push("NOT (" + inner.join(" AND ") + ")");
  }

  inList(filter.accounts, col("account_id"), false);
  inList(filter.notAccounts, col("account_id"), true);
  categoryList(filter.categories, false);
  categoryList(filter.notCategories, true);
  inList(filter.groups, col("group_id"), false);
  filedUnder();
  inList(filter.notGroups, col("group_id"), true);
  tagList(filter.tags, false);
  tagList(filter.notTags, true);

  amountRange(filter.minAmountCents, filter.maxAmountCents, false);
  amountRange(filter.notMinAmountCents, filter.notMaxAmountCents, true);

  inList(filter.types, col("type"), false);
  inList(filter.notTypes, col("type"), true);

  flag(filter.pending, col("pending"), false);
  flag(filter.notPending, col("pending"), true);
  flag(filter.excluded, col("excluded"), false);
  flag(filter.notExcluded, col("excluded"), true);
  // Needing review means still waiting: an answered row has been seen. A list
  // of the few that wait lets their index lead.
  for (const [value, negate] of [
    [filter.needsReview, false],
    [filter.notNeedsReview, true],
  ] as const)
    if (value !== undefined)
      clauses.push(
        col("transaction_id") +
          (value !== negate ? " IN" : " NOT IN") +
          " (SELECT id FROM transactions WHERE needs_review=1 AND reviewed=0)",
      );
  for (const [value, negate] of [
    [filter.unanswered, false],
    [filter.notUnanswered, true],
  ] as const)
    if (value !== undefined)
      clauses.push(
        `${col("transaction_id")} ${value !== negate ? "IN" : "NOT IN"} (${UNANSWERED})`,
      );
  if (filter.uncategorized === true)
    clauses.push(col("category_id") + " IS NULL");
  if (filter.uncategorized === false)
    clauses.push(col("category_id") + " IS NOT NULL");
  if (filter.notUncategorized === true)
    clauses.push(col("category_id") + " IS NOT NULL");
  if (filter.notUncategorized === false)
    clauses.push(col("category_id") + " IS NULL");

  return {
    sql: clauses.length ? clauses.join(" AND ") : "1=1",
    params,
  };

  function searchClause(text: string, negate: boolean) {
    const { query } = ftsMatch(text);
    if (!query) {
      clauses.push(negate ? "1=1" : "1=0");
      return;
    }
    clauses.push(
      (negate ? "NOT " : "") +
        col("transaction_id") +
        " IN (SELECT t.id FROM transaction_search JOIN transactions t ON t.rowid=transaction_search.rowid WHERE transaction_search MATCH ?)",
    );
    params.push(query);
  }

  function inList(
    values: readonly string[] | undefined,
    column: string,
    negate: boolean,
  ) {
    if (!values?.length) return;
    const marks = values.map(() => "?").join(",");
    if (negate)
      clauses.push(
        "(" + column + " IS NULL OR " + column + " NOT IN (" + marks + "))",
      );
    else clauses.push(column + " IN (" + marks + ")");
    params.push(...values);
  }

  function categoryList(
    values: Array<string | null> | undefined,
    negate: boolean,
  ) {
    if (!values?.length) return;
    const ids = values.filter((id): id is string => id !== null);
    const wantsNone = values.includes(null);
    if (!negate) {
      const parts: string[] = [];
      if (ids.length) {
        parts.push(
          col("category_id") + " IN (" + ids.map(() => "?").join(",") + ")",
        );
        params.push(...ids);
      }
      if (wantsNone) parts.push(col("category_id") + " IS NULL");
      clauses.push("(" + parts.join(" OR ") + ")");
      return;
    }
    // NOT keeps rows whose category is missing, unless the list itself
    // named uncategorized.
    if (wantsNone) {
      if (ids.length) {
        clauses.push(
          "(" +
            col("category_id") +
            " IS NOT NULL AND " +
            col("category_id") +
            " NOT IN (" +
            ids.map(() => "?").join(",") +
            "))",
        );
        params.push(...ids);
      } else clauses.push(col("category_id") + " IS NOT NULL");
      return;
    }
    clauses.push(
      "(" +
        col("category_id") +
        " IS NULL OR " +
        col("category_id") +
        " NOT IN (" +
        ids.map(() => "?").join(",") +
        "))",
    );
    params.push(...ids);
  }

  /**
   * The rows filed under the wanted categories, by index. The lines are still
   * checked one by one; this only spares reading everything else.
   */
  function filedUnder() {
    const ids = filter.categories ?? [];
    const groups = filter.groups ?? [];
    if (ids.includes(null) || !(ids.length || groups.length)) return;
    const wanted = ids.length
      ? "(" + ids.map(() => "?").join(",") + ")"
      : "(SELECT id FROM categories WHERE group_id IN (" +
        groups.map(() => "?").join(",") +
        "))";
    clauses.push(
      `${col("transaction_id")} IN (SELECT id FROM transactions WHERE category_id IN ${wanted}
 UNION ALL SELECT id FROM transactions WHERE inherits_category=1 AND inherited_category_id IN ${wanted}
 UNION ALL SELECT transaction_id FROM transaction_splits WHERE category_id IN ${wanted})`,
    );
    const values = ids.length ? (ids as string[]) : groups;
    params.push(...values, ...values, ...values);
  }

  function tagList(values: string[] | undefined, negate: boolean) {
    if (!values?.length) return;
    const marks = values.map(() => "?").join(",");
    clauses.push(
      (negate ? "NOT " : "") +
        "EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id=" +
        col("transaction_id") +
        " AND tt.deleted_at IS NULL AND tt.tag_id IN (" +
        marks +
        "))",
    );
    params.push(...values);
  }

  function amountRange(
    min: number | undefined,
    max: number | undefined,
    negate: boolean,
  ) {
    if (min === undefined && max === undefined) return;
    const inner: string[] = [];
    if (min !== undefined) {
      inner.push(col("bank_amount_cents") + " >= ?");
      params.push(min);
    }
    if (max !== undefined) {
      inner.push(col("bank_amount_cents") + " <= ?");
      params.push(max);
    }
    const matched = inner.join(" AND ");
    clauses.push(negate ? "NOT (" + matched + ")" : matched);
  }

  function flag(value: boolean | undefined, column: string, negate: boolean) {
    if (value === undefined) return;
    const want = negate ? !value : value;
    clauses.push(column + " = ?");
    params.push(want ? 1 : 0);
  }
}

function validateFilter(raw: Record<string, unknown>): Filter {
  const filter: Filter = {};
  const get = (...keys: string[]) => {
    for (const key of keys) if (raw[key] !== undefined) return raw[key];
    return undefined;
  };

  const search = textValue(get("search"), "search");
  if (search !== undefined) filter.search = search;
  const notSearch = textValue(get("not.search", "notSearch"), "not.search");
  if (notSearch !== undefined) filter.notSearch = notSearch;

  const date = textValue(get("date"), "date");
  if (date !== undefined) {
    if (date !== "cash" && date !== "budget")
      throw new FilterError("date", "Enter cash or budget.");
    filter.date = date;
  }

  assignDate(filter, "from", get("from"));
  assignDate(filter, "to", get("to"));
  const notDates = textValue(get("not.dates"), "not.dates");
  if (notDates !== undefined) {
    const [from, to] = notDates.split(",");
    if (from) assignDate(filter, "notFrom", from);
    if (to) assignDate(filter, "notTo", to);
  } else {
    assignDate(filter, "notFrom", get("not.from", "notFrom"));
    assignDate(filter, "notTo", get("not.to", "notTo"));
  }
  if (filter.from && filter.to && filter.from > filter.to)
    throw new FilterError(
      "from",
      "The start date must be on or before the end.",
    );
  if (filter.notFrom && filter.notTo && filter.notFrom > filter.notTo)
    throw new FilterError(
      "not.dates",
      "The start date must be on or before the end.",
    );

  assignIds(filter, "accounts", get("accounts"), "accounts");
  assignIds(
    filter,
    "notAccounts",
    get("not.accounts", "notAccounts"),
    "not.accounts",
  );
  assignCategories(filter, "categories", get("categories"), "categories");
  assignCategories(
    filter,
    "notCategories",
    get("not.categories", "notCategories"),
    "not.categories",
  );
  assignIds(filter, "groups", get("groups"), "groups");
  assignIds(filter, "notGroups", get("not.groups", "notGroups"), "not.groups");
  assignIds(filter, "tags", get("tags"), "tags");
  assignIds(filter, "notTags", get("not.tags", "notTags"), "not.tags");

  assignAmount(
    filter,
    "minAmountCents",
    get("minAmount", "minAmountCents"),
    "minAmount",
  );
  assignAmount(
    filter,
    "maxAmountCents",
    get("maxAmount", "maxAmountCents"),
    "maxAmount",
  );
  const notAmount = textValue(get("not.amount"), "not.amount");
  if (notAmount !== undefined) {
    const [min, max] = notAmount.split(",");
    if (min) assignAmount(filter, "notMinAmountCents", min, "not.amount");
    if (max) assignAmount(filter, "notMaxAmountCents", max, "not.amount");
  } else {
    assignAmount(
      filter,
      "notMinAmountCents",
      get("not.minAmount", "notMinAmountCents"),
      "not.minAmount",
    );
    assignAmount(
      filter,
      "notMaxAmountCents",
      get("not.maxAmount", "notMaxAmountCents"),
      "not.maxAmount",
    );
  }
  if (
    filter.minAmountCents !== undefined &&
    filter.maxAmountCents !== undefined &&
    filter.minAmountCents > filter.maxAmountCents
  )
    throw new FilterError(
      "minAmount",
      "The smallest amount must not exceed the largest.",
    );
  if (
    filter.notMinAmountCents !== undefined &&
    filter.notMaxAmountCents !== undefined &&
    filter.notMinAmountCents > filter.notMaxAmountCents
  )
    throw new FilterError(
      "not.amount",
      "The smallest amount must not exceed the largest.",
    );

  assignTypes(filter, "types", get("types"), "types");
  assignTypes(filter, "notTypes", get("not.types", "notTypes"), "not.types");

  assignBool(filter, "pending", get("pending"), "pending");
  assignBool(
    filter,
    "notPending",
    get("not.pending", "notPending"),
    "not.pending",
  );
  assignBool(filter, "excluded", get("excluded"), "excluded");
  assignBool(
    filter,
    "notExcluded",
    get("not.excluded", "notExcluded"),
    "not.excluded",
  );
  assignBool(filter, "needsReview", get("needsReview"), "needsReview");
  assignBool(
    filter,
    "notNeedsReview",
    get("not.needsReview", "notNeedsReview"),
    "not.needsReview",
  );
  assignBool(filter, "unanswered", get("unanswered"), "unanswered");
  assignBool(
    filter,
    "notUnanswered",
    get("not.unanswered", "notUnanswered"),
    "not.unanswered",
  );
  assignBool(filter, "uncategorized", get("uncategorized"), "uncategorized");
  assignBool(
    filter,
    "notUncategorized",
    get("not.uncategorized", "notUncategorized"),
    "not.uncategorized",
  );

  for (const key of Object.keys(raw)) {
    if (
      ![
        "search",
        "not.search",
        "notSearch",
        "from",
        "to",
        "not.from",
        "not.to",
        "notFrom",
        "notTo",
        "not.dates",
        "date",
        "accounts",
        "not.accounts",
        "notAccounts",
        "categories",
        "not.categories",
        "notCategories",
        "groups",
        "not.groups",
        "notGroups",
        "tags",
        "not.tags",
        "notTags",
        "minAmount",
        "maxAmount",
        "minAmountCents",
        "maxAmountCents",
        "not.minAmount",
        "not.maxAmount",
        "notMinAmountCents",
        "notMaxAmountCents",
        "not.amount",
        "types",
        "not.types",
        "notTypes",
        "pending",
        "not.pending",
        "notPending",
        "excluded",
        "not.excluded",
        "notExcluded",
        "needsReview",
        "not.needsReview",
        "notNeedsReview",
        "unanswered",
        "not.unanswered",
        "notUnanswered",
        "uncategorized",
        "not.uncategorized",
        "notUncategorized",
        "filters",
        "cursor",
        "limit",
      ].includes(key)
    )
      throw new FilterError(key, "Unknown filter.");
  }
  return filter;
}

function assignDate(
  filter: Filter,
  field: "from" | "to" | "notFrom" | "notTo",
  value: unknown,
) {
  const text = textValue(value, field);
  if (text === undefined) return;
  if (!isCalendarDate(text))
    throw new FilterError(field, "Enter a real calendar date.");
  filter[field] = text;
}

function assignIds(
  filter: Filter,
  field:
    "accounts" | "notAccounts" | "groups" | "notGroups" | "tags" | "notTags",
  value: unknown,
  label: string,
) {
  const ids = idList(value, label, false);
  if (ids) filter[field] = ids as string[];
}

function assignCategories(
  filter: Filter,
  field: "categories" | "notCategories",
  value: unknown,
  label: string,
) {
  const ids = idList(value, label, true);
  if (ids) filter[field] = ids;
}

function assignTypes(
  filter: Filter,
  field: "types" | "notTypes",
  value: unknown,
  label: string,
) {
  if (value === undefined || value === "") return;
  const items = splitList(value, label);
  const types: TransactionType[] = [];
  for (const item of items) {
    if (!TYPES.has(item as TransactionType))
      throw new FilterError(label, "Enter regular, income or transfer.");
    if (!types.includes(item as TransactionType))
      types.push(item as TransactionType);
  }
  types.sort();
  filter[field] = types;
}

function assignAmount(
  filter: Filter,
  field:
    | "minAmountCents"
    | "maxAmountCents"
    | "notMinAmountCents"
    | "notMaxAmountCents",
  value: unknown,
  label: string,
) {
  if (value === undefined || value === "") return;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(n) || Math.abs(n) > MAX_CENTS)
    throw new FilterError(label, "Enter a whole number of cents.");
  filter[field] = n;
}

function assignBool(
  filter: Filter,
  field:
    | "pending"
    | "notPending"
    | "excluded"
    | "notExcluded"
    | "needsReview"
    | "notNeedsReview"
    | "unanswered"
    | "notUnanswered"
    | "uncategorized"
    | "notUncategorized",
  value: unknown,
  label: string,
) {
  if (value === undefined || value === "") return;
  if (value === true || value === "1" || value === "true") filter[field] = true;
  else if (value === false || value === "0" || value === "false")
    filter[field] = false;
  else throw new FilterError(label, "Enter true or false.");
}

function idList(
  value: unknown,
  label: string,
  allowNone: boolean,
): Array<string | null> | undefined {
  if (value === undefined || value === "") return;
  const items = splitList(value, label);
  if (items.length > LIST_CAP) throw new FilterError(label, "Too many values.");
  const ids: Array<string | null> = [];
  for (const item of items) {
    if (allowNone && (item === "none" || item === "null")) {
      if (!ids.includes(null)) ids.push(null);
      continue;
    }
    if (!UUID.test(item)) throw new FilterError(label, "Enter a valid id.");
    if (!ids.includes(item)) ids.push(item);
  }
  ids.sort((a, b) => String(a).localeCompare(String(b)));
  return ids;
}

function splitList(value: unknown, label: string): string[] {
  if (Array.isArray(value))
    return value.flatMap((item) =>
      item === null ? ["none"] : splitList(item, label),
    );
  if (value === null) return ["none"];
  if (typeof value !== "string" && typeof value !== "number")
    throw new FilterError(label, "Enter a valid list.");
  return String(value)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function textValue(value: unknown, label: string): string | undefined {
  if (value === undefined || value === "") return;
  if (typeof value !== "string") throw new FilterError(label, "Enter text.");
  if (value.length > 1024)
    throw new FilterError(label, "That text is too long.");
  return value;
}

function boolText(value: boolean | undefined) {
  return value === undefined ? undefined : value ? "1" : "0";
}

export function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "0001-01-01") return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const length = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][
    month - 1
  ]!;
  return day <= length;
}

export { TEXT_KEYS };
