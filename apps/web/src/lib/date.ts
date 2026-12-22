// Dates are calendar dates, `YYYY-MM-DD`, and are never shifted by timezone.

export function parseDate(date: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`Not a YYYY-MM-DD date: ${date}`);
  return new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
}

const formatter = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });

const short = formatter({ month: "short", day: "numeric" });
const long = formatter({ weekday: "long", month: "long", day: "numeric" });
const month = formatter({ month: "long" });
const monthShort = formatter({ month: "short" });
const monthYear = formatter({ month: "long", year: "numeric" });
const full = formatter({ month: "short", day: "numeric", year: "numeric" });

/** "Mar 10" */
export const shortDate = (date: string) => short.format(parseDate(date));
/** "Tuesday, March 10" */
export const longDate = (date: string) => long.format(parseDate(date));
/** "Mar 10, 2026" */
export const fullDate = (date: string) => full.format(parseDate(date));
/** "March" from "2026-03" or a full date. */
export const monthName = (value: string) =>
  month.format(parseDate(`${value.slice(0, 7)}-01`));
export const shortMonthName = (value: string) =>
  monthShort.format(parseDate(`${value.slice(0, 7)}-01`));
export const monthAndYear = (value: string) =>
  monthYear.format(parseDate(`${value.slice(0, 7)}-01`));

export const daysBetween = (from: string, to: string) =>
  Math.round(
    (parseDate(to).getTime() - parseDate(from).getTime()) / 86_400_000,
  );

/** "Today", "Yesterday", or the date. */
export function relativeDay(date: string, today: string): string {
  const days = daysBetween(date, today);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return shortDate(date);
}

/** "today", "tomorrow", "in 4 days". For things still to come. */
export function dueIn(date: string, today: string): string {
  const days = daysBetween(today, date);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days < 0) return `${-days} days late`;
  return `in ${days} days`;
}
