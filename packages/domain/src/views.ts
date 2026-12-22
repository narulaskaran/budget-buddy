// Which ways of drawing an answer suit the question. Asked by the builder, so
// that nothing unfitting is offered, and by the server, so that none is saved.
import { RANGE_UNITS } from "./ranges.ts";

export const SHOWS = ["bars", "line", "donut", "table", "figure"] as const;
export type Show = (typeof SHOWS)[number];

export interface Question {
  measure: string;
  groupBy?: readonly string[];
  compare?: string;
}

export const isPeriod = (dimension: string | undefined) =>
  (RANGE_UNITS as readonly string[]).includes(dimension ?? "");

/** Best first. */
export function showsFor({ measure, groupBy = [], compare }: Question): Show[] {
  const [first, second] = groupBy;
  if (first === undefined) return ["figure"];
  const inTime = isPeriod(first);
  // Four figures to a point, or two lists of names, only read as a table.
  if (second !== undefined && (compare || !inTime || isPeriod(second)))
    return ["table"];
  const shows: Show[] = [];
  // A transaction with two tags is in both, so tags don't stack or share a ring.
  if (second !== "tag") shows.push("bars");
  if (inTime) shows.push("line");
  else if (first !== "tag" && measure !== "net" && !compare)
    shows.push("donut");
  shows.push("table");
  return shows;
}
