// Instants, such as when a file was written, shown in this device's time.
import { daysBetween, fullDate, shortDate } from "./date.ts";

/** The local calendar date of an instant, as `YYYY-MM-DD`. */
export const localDate = (at: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);

const clock = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});
export const clockTime = (at: Date) => clock.format(at);

/** "840 KB", "12.4 MB". Decimal units, as file managers show them. */
export function fileSize(bytes: number) {
  if (bytes < 1000) return `${bytes} B`;
  let value = bytes / 1000,
    unit = 0;
  const units = ["KB", "MB", "GB"];
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** "just now", "8 minutes ago", "today, 8:40 AM", "yesterday, 8:40 AM", "Mar 4". */
export function ago(instant: string, now = new Date()): string {
  const at = new Date(instant);
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60)
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const days = daysBetween(localDate(at), localDate(now));
  if (days < 1) return `today, ${clockTime(at)}`;
  if (days === 1) return `yesterday, ${clockTime(at)}`;
  return days < 300 ? shortDate(localDate(at)) : fullDate(localDate(at));
}
