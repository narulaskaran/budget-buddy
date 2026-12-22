// Any date range, with the presets people actually want. Calendar dates only.
import { resolveRange, type RelativeRange } from "@budget-buddy/domain";

export type {
  DateRange,
  RangeInput,
  RelativeRange,
} from "@budget-buddy/domain";
export { resolveRange };

/** Kept as said, so that "This month" is still this month next month. */
const PRESETS: { label: string; asked: RelativeRange }[] = [
  { label: "This month", asked: { last: 1, unit: "month", until: "today" } },
  { label: "Last month", asked: { last: 1, unit: "month", until: "last" } },
  { label: "Last 30 days", asked: { last: 30, unit: "day", until: "today" } },
  { label: "Last 90 days", asked: { last: 90, unit: "day", until: "today" } },
  { label: "This year", asked: { last: 1, unit: "year", until: "today" } },
  {
    label: "Last 12 months",
    asked: { last: 12, unit: "month", until: "today" },
  },
];

export const presets = (today: string) =>
  PRESETS.map((preset) => ({
    ...preset,
    range: resolveRange(preset.asked, today),
  }));

/** Relative dates in words: "Last month", "Last 3 full weeks". */
export function askedName({ last, unit, until = "end" }: RelativeRange) {
  const preset = PRESETS.find(
    ({ asked }) =>
      asked.last === last &&
      asked.unit === unit &&
      // The last 30 days end today either way.
      (asked.until === until || (unit === "day" && until === "end")),
  );
  if (preset) return preset.label;
  if (last === 1) {
    if (unit === "day") return until === "last" ? "Yesterday" : "Today";
    if (until === "last") return `Last ${unit}`;
    return until === "today" ? `This ${unit}` : `All of this ${unit}`;
  }
  if (until === "last")
    return unit === "day"
      ? `Last ${last} days, to yesterday`
      : `Last ${last} full ${unit}s`;
  return `Last ${last} ${unit}s${until === "end" && unit !== "day" ? ", to its end" : ""}`;
}
