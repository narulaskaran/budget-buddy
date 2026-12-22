// What a dashboard's address and widgets mean, apart from how they look.
import type { Dashboard } from "@budget-buddy/api-client";
import { isPeriod } from "@budget-buddy/domain";
import type { Address } from "@/lib/address";
import { parseDate } from "@/lib/date";
import type { RangeInput, RelativeRange } from "@/lib/range";
import { fit, type SavedView, type Show } from "../views/words.ts";

export type { Dashboard };
export type Widget = Dashboard["widgets"][number];
export type Size = Widget["size"];

export const SIZES: { value: Size; label: string; part: number }[] = [
  { value: "small", label: "A third", part: 1 / 3 },
  { value: "medium", label: "Half", part: 1 / 2 },
  { value: "large", label: "Two thirds", part: 2 / 3 },
  { value: "full", label: "Full width", part: 1 },
];
export const sizeName = (size: Size) =>
  SIZES.find((s) => s.value === size)!.label.toLowerCase();

/**
 * Between a phone and a wide screen there are two columns. A card that would
 * sit in a row alone takes the whole of it, so no hole is left.
 */
export function fullRows(widgets: readonly Widget[]) {
  const full = new Set<string>();
  let left: string | undefined;
  for (const { id, size } of widgets) {
    if (size === "large" || size === "full") {
      if (left) full.add(left);
      left = undefined;
      full.add(id);
    } else left = left ? undefined : id;
  }
  if (left) full.add(left);
  return full;
}

/** The size nearest to a part of the whole width. */
export const sizeAt = (part: number): Size =>
  SIZES.reduce((best, size) =>
    Math.abs(size.part - part) < Math.abs(best.part - part) ? size : best,
  ).value;

export function sizeBeside(size: Size, step: 1 | -1): Size {
  const at = SIZES.findIndex((s) => s.value === size) + step;
  return SIZES[Math.min(SIZES.length - 1, Math.max(0, at))]!.value;
}

/** The size a view is pinned at, which can then be changed. */
export function sizeFor({
  show,
  query,
}: Pick<SavedView, "show" | "query">): Size {
  if (show === "figure") return "small";
  return isPeriod(query.groupBy?.[0]) ? "large" : "medium";
}

/** `list` with one entry put in another place. */
export function moved<T extends { id: string }>(
  list: readonly T[],
  id: string,
  to: number,
): T[] {
  const next = list.filter((entry) => entry.id !== id);
  next.splice(
    to,
    0,
    list.find((entry) => entry.id === id)!,
  );
  return next;
}

const RELATIVE = /^([1-9]\d{0,3})-(day|week|month|year)-(today|last|end)$/;

const realDate = (text: string) => {
  try {
    parseDate(text);
    return text >= "1900-01-01";
  } catch {
    return false;
  }
};

/** The dates every widget is asked for, if the address holds any. */
export function readDates({ dates }: Address): RangeInput | undefined {
  if (!dates) return undefined;
  const relative = RELATIVE.exec(dates);
  if (relative)
    return {
      last: Number(relative[1]),
      unit: relative[2] as RelativeRange["unit"],
      until: relative[3] as RelativeRange["until"],
    };
  const [from = "", to = "", more] = dates.split(",");
  return more === undefined && realDate(from) && realDate(to) && from <= to
    ? { from, to }
    : undefined;
}

export const writeDates = (range: RangeInput | undefined): Address =>
  !range
    ? {}
    : {
        dates:
          "from" in range
            ? `${range.from},${range.to}`
            : `${range.last}-${range.unit}-${range.until ?? "end"}`,
      };

/**
 * What a widget asks. Other dates can leave a breakdown without sense, such as
 * ten years by day, so it is put right as the builder would.
 */
export function questionOf(
  view: SavedView,
  dates: RangeInput | undefined,
  today: string,
): { show: Show; query: SavedView["query"] } {
  if (!dates) return { show: view.show, query: view.query };
  const { show, query } = fit(
    { ...view, query: { ...view.query, range: dates } },
    today,
  );
  return { show, query };
}
