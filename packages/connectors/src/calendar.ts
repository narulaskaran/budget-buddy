// Calendar-date arithmetic in UTC only, so no time zone can move a day.
import { monthOf } from "@budget-buddy/domain";

const DAY_MS = 86_400_000;

function utc(date: string): number {
  monthOf(date); // rejects anything that is not a real calendar date
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year!, month! - 1, day);
}

export const addDays = (date: string, days: number): string =>
  new Date(utc(date) + days * DAY_MS).toISOString().slice(0, 10);

/** 0 is Sunday. */
export const weekday = (date: string): number =>
  new Date(utc(date)).getUTCDay();
