// Dates said in words, such as "the last 3 months", worked out from today.
import { addMonths, daysBetween, daysInMonth, monthOf } from "./dates.ts";
import { addDays } from "./recurring.ts";

export const RANGE_UNITS = ["day", "week", "month", "year"] as const;
export type RangeUnit = (typeof RANGE_UNITS)[number];
export type DateRange = { from: string; to: string };
export type RelativeRange = {
  last: number;
  unit: RangeUnit;
  /**
   * Where it stops: at the end of today's unit (the default), at today, or
   * before today's unit, so that the last month is the one before this.
   */
  until?: "end" | "today" | "last";
};
/** Fixed dates, or the last n calendar units. */
export type RangeInput = DateRange | RelativeRange;

export const monthEnd = (month: string) => `${month}-${daysInMonth(month)}`;
/** The Monday of a date's week. */
export const weekOf = (date: string) =>
  addDays(date, -(((daysBetween("2001-01-01", date) % 7) + 7) % 7));

export function resolveRange(range: RangeInput, today: string): DateRange {
  if ("from" in range) return { from: range.from, to: range.to };
  const { last, unit, until = "end" } = range;
  // How many units ago the range ends, and starts.
  const end = until === "last" ? 1 : 0;
  const start = end + last - 1;
  const stop = (to: string) => (until === "today" ? today : to);
  if (unit === "day")
    return { from: addDays(today, -start), to: addDays(today, -end) };
  if (unit === "week") {
    const monday = weekOf(today);
    return {
      from: addDays(monday, -7 * start),
      to: stop(addDays(monday, 6 - 7 * end)),
    };
  }
  if (unit === "month") {
    const month = monthOf(today);
    return {
      from: `${addMonths(month, -start)}-01`,
      to: stop(monthEnd(addMonths(month, -end))),
    };
  }
  const year = Number(today.slice(0, 4));
  return { from: `${year - start}-01-01`, to: stop(`${year - end}-12-31`) };
}
