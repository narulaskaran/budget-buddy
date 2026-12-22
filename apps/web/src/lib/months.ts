// Calendar months as `YYYY-MM`, the way the API and the address write them.
import { parseDate } from "./date.ts";

export const monthOf = (date: string) => date.slice(0, 7);

export function addMonths(month: string, count: number): string {
  const first = parseDate(`${month}-01`);
  first.setUTCMonth(first.getUTCMonth() + count);
  return first.toISOString().slice(0, 7);
}

/** The first and last day, both included. */
export function monthDates(month: string): { from: string; to: string } {
  const after = parseDate(`${addMonths(month, 1)}-01`);
  after.setUTCDate(0);
  return { from: `${month}-01`, to: after.toISOString().slice(0, 10) };
}

/** A month read from the address, or `fallback` if it is not a real one. */
export function readMonth(value: unknown, fallback: string): string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
    ? value
    : fallback;
}
