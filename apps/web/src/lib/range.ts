// Any date range, with the presets people actually want. Calendar dates only.
import { parseDate } from "./date.ts";

export interface DateRange {
  from: string;
  to: string;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);
const utc = (year: number, month: number, day: number) =>
  iso(new Date(Date.UTC(year, month, day)));

export function presets(today: string): { label: string; range: DateRange }[] {
  const date = parseDate(today);
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const d = date.getUTCDate();
  return [
    { label: "This month", range: { from: utc(y, m, 1), to: today } },
    {
      label: "Last month",
      range: { from: utc(y, m - 1, 1), to: utc(y, m, 0) },
    },
    { label: "Last 30 days", range: { from: utc(y, m, d - 29), to: today } },
    { label: "Last 90 days", range: { from: utc(y, m, d - 89), to: today } },
    { label: "This year", range: { from: utc(y, 0, 1), to: today } },
    {
      label: "Last 12 months",
      range: { from: utc(y, m - 11, 1), to: today },
    },
  ];
}
