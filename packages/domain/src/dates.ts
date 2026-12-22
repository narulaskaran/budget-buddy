// Calendar arithmetic on `YYYY-MM-DD` and `YYYY-MM` strings. Integer maths only:
// no Date object, so no timezone can shift a day.

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;
const pad = (value: number, width: number): string =>
  String(value).padStart(width, "0");

function parseMonth(month: string): { year: number; month: number } {
  const match = MONTH.exec(month);
  const parsed = { year: Number(match?.[1]), month: Number(match?.[2]) };
  if (!match || parsed.month < 1 || parsed.month > 12)
    throw new Error(`Not a month: ${month}`);
  return parsed;
}

const monthLength = (year: number, month: number): number => {
  if (month === 2)
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
};

export function daysInMonth(month: string): number {
  const { year, month: m } = parseMonth(month);
  return monthLength(year, m);
}

function parseDate(date: string): { year: number; month: number; day: number } {
  const match = DATE.exec(date);
  const [year, month, day] = [
    Number(match?.[1]),
    Number(match?.[2]),
    Number(match?.[3]),
  ];
  if (
    !match ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > monthLength(year, month)
  ) {
    throw new Error(`Not a calendar date: ${date}`);
  }
  return { year, month, day };
}

export function monthOf(date: string): string {
  parseDate(date);
  return date.slice(0, 7);
}

export const dayOfMonth = (date: string): number => parseDate(date).day;

export const firstDay = (month: string): string => {
  parseMonth(month);
  return `${month}-01`;
};

export function addMonths(month: string, count: number): string {
  const { year, month: m } = parseMonth(month);
  const index = year * 12 + (m - 1) + count;
  return `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1, 2)}`;
}

const dayNumbers = new Map<string, number>();

/** Days since a fixed origin (proleptic Gregorian calendar). */
export function dayNumber(date: string): number {
  const cached = dayNumbers.get(date);
  if (cached !== undefined) return cached;
  const { year, month, day } = parseDate(date);
  // Count years from March so the leap day falls at the end.
  const y = month <= 2 ? year - 1 : year;
  const dayOfYear = Math.floor((153 * ((month + 9) % 12) + 2) / 5) + day - 1;
  const value =
    y * 365 +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) +
    dayOfYear;
  dayNumbers.set(date, value);
  return value;
}

/** Positive when `to` is after `from`. */
export const daysBetween = (from: string, to: string): number =>
  dayNumber(to) - dayNumber(from);
