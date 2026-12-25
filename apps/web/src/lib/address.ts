// Filters live in the address, spelled as the API spells them (item 11), so a
// link or a reload shows the same list and the same text asks the server.
import type { Filter } from "@/components/filter-bar";
import { parseDate } from "./date.ts";

/** Fields whose ids share one parameter: any of them matches. */
const LISTS = ["categories", "groups", "accounts", "tags", "types"] as const;
const FLAGS = [
  "pending",
  "excluded",
  "needsReview",
  "unanswered",
  "uncategorized",
] as const;

export type Address = Record<string, string>;

const realDate = (date: string) => {
  try {
    parseDate(date);
    return true;
  } catch {
    return false;
  }
};

const range = (value: string, part: (text: string) => boolean) => {
  const sides = value.split(",");
  return (
    sides.length === 2 &&
    sides.some(Boolean) &&
    sides.every((side) => !side || part(side))
  );
};
const isAmount = (value: string) =>
  range(value, (text) => /^-?\d{1,12}$/.test(text));
const isDates = (value: string) => range(value, realDate);

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A range whose start is past its end matches nothing the server accepts. */
const ordered = (value: string, numeric: boolean) => {
  const [low, high] = value.split(",") as [string, string];
  if (!low || !high) return true;
  return numeric ? Number(low) <= Number(high) : low <= high;
};

/** The filters an address holds. Anything the server would refuse is dropped. */
export function readFilters(search: Record<string, unknown>): Filter[] {
  const filters: Filter[] = [];
  const text = (key: string) => {
    const value = search[key];
    return typeof value === "string" || typeof value === "number"
      ? String(value)
      : "";
  };
  const add = (field: string, value: string, negated: boolean) =>
    filters.push({ field, value, negated });
  for (const negated of [false, true]) {
    const prefix = negated ? "not." : "";
    for (const field of LISTS)
      for (const id of new Set(text(prefix + field).split(",")))
        if (
          (field === "types" && /^(regular|income|transfer)$/.test(id)) ||
          (field === "categories" && id === "none") ||
          (field !== "types" && UUID.test(id))
        )
          add(field, id, negated);
    for (const flag of FLAGS)
      if (text(prefix + flag) === "1") add("status", flag, negated);
    if (!negated && text("date") === "budget")
      add("status", "budgetDate", false);
    const dates = negated
      ? text("not.dates")
      : text("from") || text("to")
        ? `${text("from")},${text("to")}`
        : "";
    if (isDates(dates) && ordered(dates, false)) add("dates", dates, negated);
    const amount = negated
      ? text("not.amount")
      : text("minAmount") || text("maxAmount")
        ? `${text("minAmount")},${text("maxAmount")}`
        : "";
    if (isAmount(amount) && ordered(amount, true))
      add("amount", amount, negated);
  }
  const words = text("not.search");
  if (words) add("words", words.slice(0, 1024), true);
  return filters;
}

export function writeFilters(filters: readonly Filter[]): Address {
  const address: Address = {};
  for (const { field, value, negated } of filters) {
    const key = (negated ? "not." : "") + field;
    if ((LISTS as readonly string[]).includes(field))
      address[key] = address[key] ? `${address[key]},${value}` : value;
    else if (field === "status" && value === "budgetDate") {
      // Which date the range goes by: there is nothing to leave out.
      if (!negated) address.date = "budget";
    } else if (field === "status")
      address[(negated ? "not." : "") + value] = "1";
    else if (field === "words") address["not.search"] = value;
    else if (negated) address[`not.${field}`] = value;
    else {
      const [low, high] = value.split(",") as [string, string];
      const [from, to] =
        field === "dates" ? ["from", "to"] : ["minAmount", "maxAmount"];
      if (low) address[from!] = low;
      if (high) address[to!] = high;
    }
  }
  return address;
}

/**
 * Adds a filter. Dates and amounts hold one range each way, so a new one
 * replaces the old.
 */
export function addFilter(
  filters: readonly Filter[],
  next: Filter,
  replacing?: Filter,
): Filter[] {
  const single = next.field === "dates" || next.field === "amount";
  const same = (a: Filter, b: Filter) =>
    a.field === b.field &&
    a.negated === b.negated &&
    (single || a.value === b.value);
  const at = filters.findIndex((f) => f === replacing || same(f, next));
  if (at < 0) return [...filters, next];
  return filters
    .map((f, i) => (i === at ? next : f))
    .filter((f, i) => i === at || !same(f, next));
}
