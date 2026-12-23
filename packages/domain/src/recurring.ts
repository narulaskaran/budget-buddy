// Recurring bills and income. Detection fills a bill's schedule once; later
// runs read that schedule. Matching assigns each transaction and occurrence
// at most once. Money is integer cents, outflow negative.
import {
  addMonths,
  dayNumber,
  dayOfMonth,
  daysBetween,
  daysInMonth,
  monthOf,
} from "./dates.ts";
import { checkCents } from "./money.ts";
import { compare, merchantKey } from "./order.ts";
import type { AccountKind, TransactionType } from "./types.ts";

export const RECURRING_INTERVALS = [
  "weekly",
  "biweekly",
  "semimonthly",
  "monthly",
  "quarterly",
  "yearly",
] as const;
export type RecurringInterval = (typeof RECURRING_INTERVALS)[number];

export type RecurringDecision = "suggested" | "confirmed" | "dismissed";
export type OccurrenceStatus = "expected" | "matched" | "skipped" | "overdue";

/** Guesses, tested at the edges in recurring.test.ts. */
export const MATCH_WINDOW_DAYS: Record<RecurringInterval, number> = {
  weekly: 2,
  biweekly: 3,
  semimonthly: 4,
  monthly: 5,
  quarterly: 7,
  yearly: 10,
};
export const STABLE_AMOUNT_CENTS = 500;
export const STABLE_AMOUNT_RATIO = 0.08;
export const CLEAR_OCCURRENCES = 3;
export const SUGGEST_OCCURRENCES = 2;
/** Uncategorized weekly or biweekly outflows below this look like a habit. */
export const SMALL_OUTFLOW_CENTS = 50_00;
/** A varying series with a wider spread than this is not one bill. */
export const VARYING_SPREAD_LIMIT = 6;

const INTERVAL_DAYS: Record<RecurringInterval, number> = {
  weekly: 7,
  biweekly: 14,
  semimonthly: 16,
  monthly: 31,
  quarterly: 93,
  yearly: 366,
};

/** How far from a bill's date a charge can be and still be that cycle's: half a cycle. */
export const billReach = (interval: RecurringInterval): number =>
  Math.floor(INTERVAL_DAYS[interval] / 2);

export interface RecurringTx {
  id: string;
  accountId: string;
  date: string;
  amountCents: number;
  merchant: string;
  pending?: boolean;
  deleted?: boolean;
  voided?: boolean;
  categoryId?: string | null;
  plaidPrimary?: string;
  plaidDetailed?: string;
  userType?: TransactionType;
  ruleType?: TransactionType;
  pendingTransactionId?: string;
  refundOf?: string;
  accountKind?: AccountKind;
}

export interface PriceChange {
  oldAmountCents: number;
  newAmountCents: number;
  date: string;
}

export interface BillSchedule {
  interval: RecurringInterval;
  anchorDay: number | null;
  anchorDay2: number | null;
  anchorDate: string | null;
  varying: boolean;
  amountCents: number;
}

export interface RecurringCandidate extends BillSchedule {
  merchant: string;
  name: string;
  direction: "bill" | "income";
  confidence: "clear" | "suggestion";
  reason: string;
  transactionIds: string[];
  priceChange: PriceChange | null;
  categoryHint: string | null;
}

export interface MatchableOccurrence {
  id: string;
  dueDate: string;
  amountCents: number;
  skipped?: boolean;
  matchedTransactionId?: string | null;
}

export interface MatchBill {
  id: string;
  merchant: string;
  interval: RecurringInterval;
  amountCents: number;
  varying: boolean;
  occurrences: MatchableOccurrence[];
}

const pad = (value: number): string => String(value).padStart(2, "0");

export function addDays(date: string, days: number): string {
  dayOfMonth(date);
  const utc = Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10)) + days,
  );
  return new Date(utc).toISOString().slice(0, 10);
}

export const weekday = (date: string): number => {
  dayOfMonth(date);
  return new Date(
    Date.UTC(
      Number(date.slice(0, 4)),
      Number(date.slice(5, 7)) - 1,
      Number(date.slice(8, 10)),
    ),
  ).getUTCDay();
};

export function dueOn(month: string, anchorDay: number): string {
  const last = daysInMonth(month);
  const day = Math.min(Math.max(1, anchorDay), last);
  return `${month}-${pad(day)}`;
}

const cardPayment = (t: RecurringTx): boolean =>
  Boolean(
    t.plaidDetailed?.includes("CREDIT_CARD_PAYMENT") ||
    t.plaidPrimary?.includes("CREDIT_CARD_PAYMENT"),
  );

const plaidTransfer = (t: RecurringTx): boolean =>
  t.plaidPrimary === "TRANSFER_IN" || t.plaidPrimary === "TRANSFER_OUT";

export function neverRecurring(t: RecurringTx): boolean {
  if (t.userType === "transfer" || t.ruleType === "transfer") return true;
  if (cardPayment(t) || plaidTransfer(t)) return true;
  if (t.amountCents > 0 && t.accountKind === "loan") return true;
  if (t.refundOf) return true;
  return false;
}

export function eligibleTransactions(
  transactions: readonly RecurringTx[],
): RecurringTx[] {
  const live = transactions.filter((t) => !t.deleted && !t.voided);
  const replaced = new Set(
    live.filter((t) => !t.pending).map((t) => t.pendingTransactionId),
  );
  const seen = new Set<string>();
  const keyCache = new Map<string, string>();
  const norm = (raw: string): string => {
    let key = keyCache.get(raw);
    if (key === undefined) {
      key = merchantKey(raw);
      keyCache.set(raw, key);
    }
    return key;
  };
  const out: RecurringTx[] = [];
  for (const t of live) {
    if (seen.has(t.id)) throw new Error(`Duplicate transaction id: ${t.id}`);
    seen.add(t.id);
    dayNumber(t.date);
    checkCents(t.amountCents, `Amount of ${t.id}`);
    if (t.pending && replaced.has(t.id)) continue;
    if (neverRecurring(t)) continue;
    if (norm(t.merchant) === "") continue;
    out.push(t);
  }
  return out;
}

/** Median by index in the sorted list: the middle value, no averaging. */
export function medianByIndex(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

const hay = (t: RecurringTx): string =>
  `${t.plaidPrimary ?? ""} ${t.plaidDetailed ?? ""}`.toUpperCase();

export function habitCategory(t: RecurringTx): boolean {
  const text = hay(t);
  return (
    text.includes("FOOD_AND_DRINK") ||
    text.includes("GROCER") ||
    text.includes("RESTAURANT") ||
    text.includes("COFFEE") ||
    text.includes("TRANSPORTATION_GAS") ||
    text.includes("/GAS") ||
    text.includes("GENERAL_MERCHANDISE") ||
    text.includes("RIDE") ||
    text.includes("TAXI")
  );
}

export function utilityCategory(t: RecurringTx): boolean {
  const text = hay(t);
  return (
    text.includes("GAS_AND_ELECTRICITY") ||
    text.includes("UTILIT") ||
    text.includes("WATER") ||
    text.includes("HEATING")
  );
}

export function billCategory(t: RecurringTx): boolean {
  const text = hay(t);
  if (habitCategory(t)) return false;
  return (
    text.includes("RENT") ||
    text.includes("UTILIT") ||
    text.includes("INTERNET") ||
    text.includes("TELEPHONE") ||
    text.includes("INSURANCE") ||
    text.includes("SUBSCRIPTION") ||
    text.includes("TV_AND_MOVIES") ||
    text.includes("MUSIC") ||
    text.includes("LOAN_PAYMENTS") ||
    text.includes("GYM") ||
    text.includes("FITNESS") ||
    text.includes("INCOME") ||
    text.includes("WAGES") ||
    text.includes("PAYROLL")
  );
}

const amountClose = (
  actual: number,
  expected: number,
  varying: boolean,
): boolean => {
  if (varying)
    return (
      Math.sign(actual) === Math.sign(expected) &&
      Math.abs(actual) * 4 >= Math.abs(expected) &&
      Math.abs(actual) <= Math.abs(expected) * 4
    );
  const slack = Math.max(
    STABLE_AMOUNT_CENTS,
    Math.round(Math.abs(expected) * STABLE_AMOUNT_RATIO),
  );
  return Math.abs(actual - expected) <= slack;
};

function gapsOf(rows: readonly RecurringTx[]): number[] {
  const gaps: number[] = [];
  for (let i = 1; i < rows.length; i++)
    gaps.push(daysBetween(rows[i - 1]!.date, rows[i]!.date));
  return gaps;
}

function perMonth(rows: readonly RecurringTx[]): number {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const month = row.date.slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  return medianByIndex([...counts.values()]);
}

function mostly(gaps: readonly number[], lo: number, hi: number): boolean {
  if (!gaps.length) return false;
  let hits = 0;
  for (let i = 0; i < gaps.length; i++) {
    const g = gaps[i]!;
    if (g >= lo && g <= hi) hits++;
  }
  return hits / gaps.length >= 0.7;
}

function missedOk(gaps: readonly number[], lo: number, hi: number): boolean {
  if (!gaps.length) return false;
  const lo2 = lo * 2 - 3;
  const hi2 = hi * 2 + 3;
  let single = 0;
  let double = 0;
  for (let i = 0; i < gaps.length; i++) {
    const g = gaps[i]!;
    if (g >= lo && g <= hi) single++;
    else if (g >= lo2 && g <= hi2) double++;
  }
  // Mostly double gaps are a slower rhythm, not payments that went missing.
  return single >= double && (single + double) / gaps.length >= 0.7;
}

const monthDays = (year: number, month: number): number => {
  if (month === 2)
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
};

const ymdDayNumber = (year: number, month: number, day: number): number => {
  const y = month <= 2 ? year - 1 : year;
  const dayOfYear = Math.floor((153 * ((month + 9) % 12) + 2) / 5) + day - 1;
  return (
    y * 365 +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) +
    dayOfYear
  );
};

const dayKey = (date: string): number => {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const last = monthDays(year, month);
  return day === last && day >= 28 ? 31 : day;
};

function dayModes(rows: readonly RecurringTx[]): number[] {
  const counts = new Map<number, number>();
  for (const row of rows) {
    const key = dayKey(row.date);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([day]) => day);
}

function monthsWithThree(rows: readonly RecurringTx[]): boolean {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const month = row.date.slice(0, 7);
    const next = (counts.get(month) ?? 0) + 1;
    if (next >= 3) return true;
    counts.set(month, next);
  }
  return false;
}

/** Integer pay + anchor distance to an anchor day (31 = month end) without allocations. */
function anchorDistances(
  dn: number,
  year: number,
  month: number,
  anchor: number,
): { pay: number; plain: number } {
  let pay = Infinity;
  let plain = Infinity;
  for (let n = -1; n <= 1; n++) {
    let m = month + n;
    let y = year;
    if (m === 0) {
      m = 12;
      y -= 1;
    } else if (m === 13) {
      m = 1;
      y += 1;
    }
    const last = monthDays(y, m);
    const dueDay = anchor < last ? (anchor < 1 ? 1 : anchor) : last;
    const dueDn = ymdDayNumber(y, m, dueDay);
    const diff = Math.abs(dn - dueDn);
    if (diff < plain) plain = diff;
    const wd = (((dueDn + 3) % 7) + 7) % 7;
    const p =
      (wd === 6 && (dn === dueDn - 1 || dn === dueDn + 2)) ||
      (wd === 0 && (dn === dueDn - 2 || dn === dueDn + 1))
        ? 0
        : diff;
    if (p < pay) pay = p;
  }
  return { pay, plain };
}

/**
 * The two days of the month with the smallest total distance to the rows. A
 * weekend moves pay earlier, so days up to two after a seen day are tried too.
 * On a tie the later anchor wins, which prefers month end.
 */
function twoAnchors(
  rows: readonly RecurringTx[],
): { first: number; second: number } | null {
  const tried = new Set([1, 15, 31]);
  const parsed = rows.map((row) => {
    const year = Number(row.date.slice(0, 4));
    const month = Number(row.date.slice(5, 7));
    const day = Number(row.date.slice(8, 10));
    const last = monthDays(year, month);
    for (let n = 0; n <= 2; n++) {
      let d = day + n;
      let l = last;
      if (d > last) {
        d -= last;
        l = monthDays(
          month === 12 ? year + 1 : year,
          month === 12 ? 1 : month + 1,
        );
      }
      tried.add(d === l && d >= 28 ? 31 : d);
    }
    return { dn: dayNumber(row.date), year, month };
  });
  const days = [...tried].sort((a, b) => b - a);
  // Weekend shifts are free; the plain distance only settles ties.
  const distance = new Map<number, number[]>();
  for (const day of days) {
    const list: number[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const p = parsed[i]!;
      const d = anchorDistances(p.dn, p.year, p.month, day);
      list.push(d.pay + d.plain / 1000);
    }
    distance.set(day, list);
  }
  let best: { first: number; second: number; total: number } | null = null;
  for (const second of days)
    for (const first of days) {
      if (second - first < 8 || first + 31 - second < 8) continue;
      const a = distance.get(first)!;
      const b = distance.get(second)!;
      let total = 0;
      for (let i = 0; i < rows.length; i++)
        total += a[i]! < b[i]! ? a[i]! : b[i]!;
      if (!best || total < best.total) best = { first, second, total };
    }
  if (!best) return null;
  const { first, second } = best;
  const a = distance.get(first)!;
  const b = distance.get(second)!;
  let covered = 0;
  for (let i = 0; i < rows.length; i++)
    if ((a[i]! < b[i]! ? a[i]! : b[i]!) <= 3) covered++;
  return covered / rows.length >= 0.8 ? { first, second } : null;
}

/** Days between a payment and its due day, or 0 if a weekend explains them. */
function payDistance(date: string, anchor: number): number {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return anchorDistances(dayNumber(date), year, month, anchor).pay;
}

/** Whether an exact 14-day rhythm explains the rows at least as well. */
function fitsFortnights(
  rows: readonly RecurringTx[],
  anchors: { first: number; second: number },
): boolean {
  const phases = rows.map((r) => daysBetween(rows[0]!.date, r.date) % 14);
  const fortnights = Math.min(
    ...[...new Set(phases)].map((phase) =>
      phases.reduce((sum, p) => {
        const gap = Math.abs(p - phase);
        return sum + Math.min(gap, 14 - gap);
      }, 0),
    ),
  );
  let monthly = 0;
  for (const row of rows)
    monthly += Math.min(
      payDistance(row.date, anchors.first),
      payDistance(row.date, anchors.second),
    );
  // One payday a day off is a holiday.
  return (fortnights === 1 ? 0 : fortnights) <= monthly;
}

function identicalAmounts(rows: readonly RecurringTx[]): boolean {
  return rows.every((r) => r.amountCents === rows[0]!.amountCents);
}

function priceInProgress(rows: readonly RecurringTx[]): boolean {
  if (rows.length < 3) return false;
  const latest = rows[rows.length - 1]!.amountCents;
  const previous = rows[rows.length - 2]!.amountCents;
  if (latest === previous) return false;
  return rows.slice(0, -1).every((r) => r.amountCents === previous);
}

function onePriceChange(rows: readonly RecurringTx[]): PriceChange | null {
  if (rows.length < 3) return null;
  const latest = rows[rows.length - 1]!.amountCents;
  let start = rows.length - 1;
  while (start > 0 && rows[start - 1]!.amountCents === latest) start -= 1;
  if (start === 0 || rows.length - start < 2) return null;
  const previous = rows[start - 1]!.amountCents;
  if (previous === latest) return null;
  return {
    oldAmountCents: previous,
    newAmountCents: latest,
    date: rows[start]!.date,
  };
}

function detectInterval(rows: readonly RecurringTx[]): {
  interval: RecurringInterval;
  anchorDay: number | null;
  anchorDay2: number | null;
  anchorDate: string | null;
} | null {
  if (rows.length < SUGGEST_OCCURRENCES) return null;
  const gaps = gapsOf(rows);
  // Shifts over a month's end distort the count per month, so go by the rate.
  const span = daysBetween(rows[0]!.date, rows[rows.length - 1]!.date);
  const rate = span > 0 ? ((rows.length - 1) * 30.44) / span : 0;
  const twiceMonthly = rate >= 1.5 && rate <= 2.5;
  const anchors = rows.length >= 4 && twiceMonthly ? twoAnchors(rows) : null;

  if (
    anchors &&
    (rows.length >= 6 || !monthsWithThree(rows)) &&
    !fitsFortnights(rows, anchors)
  )
    return {
      interval: "semimonthly",
      anchorDay: anchors.first,
      anchorDay2: anchors.second,
      anchorDate: null,
    };

  if (mostly(gaps, 6, 8) || (missedOk(gaps, 6, 8) && medianByIndex(gaps) <= 10))
    return {
      interval: "weekly",
      anchorDay: null,
      anchorDay2: null,
      anchorDate: rows[0]!.date,
    };
  if (
    (mostly(gaps, 13, 16) || missedOk(gaps, 13, 16)) &&
    (monthsWithThree(rows) || medianByIndex(gaps) <= 16)
  )
    return {
      interval: "biweekly",
      anchorDay: null,
      anchorDay2: null,
      anchorDate: rows[0]!.date,
    };
  if (mostly(gaps, 26, 34) || missedOk(gaps, 26, 34))
    return {
      interval: "monthly",
      anchorDay: dayModes(rows)[0] ?? dayOfMonth(rows[0]!.date),
      anchorDay2: null,
      anchorDate: null,
    };
  if (mostly(gaps, 85, 100) || missedOk(gaps, 85, 100))
    return {
      interval: "quarterly",
      anchorDay: dayModes(rows)[0] ?? dayOfMonth(rows[0]!.date),
      anchorDay2: null,
      anchorDate: null,
    };
  if (mostly(gaps, 350, 380) || missedOk(gaps, 350, 380))
    return {
      interval: "yearly",
      anchorDay: dayModes(rows)[0] ?? dayOfMonth(rows[0]!.date),
      anchorDay2: null,
      anchorDate: null,
    };
  return null;
}

function clusterByExactAmount(rows: readonly RecurringTx[]): RecurringTx[][] {
  const groups = new Map<number, RecurringTx[]>();
  for (const row of rows) {
    const list = groups.get(row.amountCents);
    if (list) list.push(row);
    else groups.set(row.amountCents, [row]);
  }
  return [...groups.values()];
}

function confidenceOf(
  rows: RecurringTx[],
  interval: RecurringInterval,
  varying: boolean,
): "clear" | "suggestion" | null {
  if (rows.length < SUGGEST_OCCURRENCES) return null;
  const habit = rows.some(habitCategory);
  const identical = identicalAmounts(rows);
  if (habit && interval === "weekly" && !identical) return null;
  // Two different amounts coming in are refunds more often than pay.
  if (rows.length < CLEAR_OCCURRENCES)
    return !identical && rows[0]!.amountCents > 0 ? null : "suggestion";
  const smallUncategorized =
    (interval === "weekly" || interval === "biweekly") &&
    rows.every(
      (r) =>
        !r.plaidPrimary &&
        !r.plaidDetailed &&
        r.amountCents < 0 &&
        -r.amountCents < SMALL_OUTFLOW_CENTS,
    );
  if (habit || smallUncategorized) return "suggestion";
  if (varying && !rows.some(utilityCategory)) return "suggestion";
  const stable =
    identical ||
    Boolean(onePriceChange(rows)) ||
    priceInProgress(rows) ||
    rows.every((r) => r.amountCents === rows[rows.length - 1]!.amountCents);
  if (rows.some(billCategory) || (stable && !varying)) return "clear";
  return "suggestion";
}

function candidateFrom(
  rows: RecurringTx[],
  detected: {
    interval: RecurringInterval;
    anchorDay: number | null;
    anchorDay2: number | null;
    anchorDate: string | null;
  },
): RecurringCandidate | null {
  const change = onePriceChange(rows);
  const varying =
    !change &&
    !priceInProgress(rows) &&
    !identicalAmounts(rows) &&
    (detected.interval === "monthly" || detected.interval === "semimonthly");
  const latest = change ? rows.filter((r) => r.date >= change.date) : rows;
  const amountCents = medianByIndex(latest.map((r) => r.amountCents));
  const sizes = latest.map((r) => Math.abs(r.amountCents));
  if (varying && Math.max(...sizes) > Math.min(...sizes) * VARYING_SPREAD_LIMIT)
    return null;
  const confidence = confidenceOf(rows, detected.interval, varying);
  if (!confidence) return null;
  const direction = amountCents < 0 ? "bill" : "income";
  const name = rows[0]!.merchant.trim();
  const reason =
    confidence === "clear"
      ? `${rows.length} ${detected.interval} ${direction === "bill" ? "payments" : "deposits"} at ${name}`
      : `${rows.length} ${detected.interval} ${direction === "bill" ? "payments" : "deposits"} at ${name}; waiting for a click`;
  return {
    merchant: name,
    name,
    interval: detected.interval,
    amountCents,
    direction,
    confidence,
    reason: varying ? `${reason}, amounts vary` : reason,
    transactionIds: rows.map((r) => r.id),
    anchorDay: detected.anchorDay,
    anchorDay2: detected.anchorDay2,
    anchorDate: detected.anchorDate,
    varying,
    priceChange: change,
    categoryHint:
      rows.find(billCategory)?.plaidDetailed ?? rows[0]!.plaidDetailed ?? null,
  };
}

function seriesCandidates(rows: RecurringTx[]): RecurringCandidate[] {
  if (rows.length >= 8 && perMonth(rows) > 6) {
    const clusteredOnly: RecurringCandidate[] = [];
    for (const cluster of clusterByExactAmount(rows)) {
      if (cluster.length < CLEAR_OCCURRENCES) continue;
      const detected = detectInterval(cluster);
      if (!detected || detected.interval === "weekly") continue;
      const candidate = candidateFrom(cluster, detected);
      if (candidate) clusteredOnly.push(candidate);
    }
    return clusteredOnly;
  }
  const clustered: RecurringCandidate[] = [];
  for (const cluster of clusterByExactAmount(rows)) {
    if (cluster.length < SUGGEST_OCCURRENCES) continue;
    const detected = detectInterval(cluster);
    if (!detected) continue;
    if (
      detected.interval === "weekly" ||
      detected.interval === "biweekly" ||
      detected.interval === "semimonthly"
    )
      continue;
    const candidate = candidateFrom(cluster, detected);
    if (candidate) clustered.push(candidate);
  }
  const monthById = new Map(rows.map((r) => [r.id, monthOf(r.date)]));
  const seen = new Set<string>();
  const overlapping =
    clustered.length >= 2 &&
    clustered.some((candidate) => {
      const own = new Set(
        candidate.transactionIds.map((id) => monthById.get(id)!),
      );
      const hit = [...own].some((month) => seen.has(month));
      for (const month of own) seen.add(month);
      return hit;
    });
  if (overlapping) return clustered;
  const whole = detectInterval(rows);
  if (whole) {
    const candidate = candidateFrom(rows, whole);
    if (candidate) return [candidate];
  }
  return clustered;
}

export function detectRecurring(
  transactions: readonly RecurringTx[],
  options: { merchants?: readonly string[] } = {},
): RecurringCandidate[] {
  const wanted = options.merchants
    ? new Set(options.merchants.map(merchantKey))
    : null;
  const keyCache = new Map<string, string>();
  const norm = (raw: string): string => {
    let key = keyCache.get(raw);
    if (key === undefined) {
      key = merchantKey(raw);
      keyCache.set(raw, key);
    }
    return key;
  };
  const groups = new Map<string, RecurringTx[]>();
  for (const t of eligibleTransactions(transactions)) {
    const key = norm(t.merchant);
    if (wanted && !wanted.has(key)) continue;
    const gKey = `${key}\0${t.amountCents < 0 ? "out" : "in"}`;
    const list = groups.get(gKey);
    if (list) list.push(t);
    else groups.set(gKey, [t]);
  }
  const candidates: RecurringCandidate[] = [];
  for (const rows of groups.values())
    candidates.push(
      ...seriesCandidates(
        rows.sort((a, b) => compare(a.date, b.date) || compare(a.id, b.id)),
      ),
    );
  return candidates.sort(
    (a, b) =>
      compare(merchantKey(a.merchant), merchantKey(b.merchant)) ||
      a.amountCents - b.amountCents ||
      compare(a.interval, b.interval),
  );
}

export function yearlyCostCents(
  interval: RecurringInterval,
  amountCents: number,
  expectedCreditCents = 0,
): number {
  const perYear = {
    weekly: 52,
    biweekly: 26,
    semimonthly: 24,
    monthly: 12,
    quarterly: 4,
    yearly: 1,
  }[interval];
  return (amountCents + expectedCreditCents) * perYear;
}

export function occurrenceStatus(options: {
  dueDate: string;
  today: string;
  skipped?: boolean;
  matchedTransactionId?: string | null;
  matchedLive?: boolean;
}): OccurrenceStatus {
  if (options.skipped) return "skipped";
  if (options.matchedTransactionId && options.matchedLive !== false)
    return "matched";
  if (options.dueDate < options.today) return "overdue";
  return "expected";
}

export function nextDueDate(options: {
  interval: RecurringInterval;
  after: string;
  anchorDay: number | null;
  anchorDay2: number | null;
  anchorDate?: string | null;
}): string {
  const { interval, after } = options;
  if (interval === "weekly") return addDays(after, 7);
  if (interval === "biweekly") return addDays(after, 14);
  if (interval === "yearly") {
    const month = addMonths(monthOf(after), 12);
    return dueOn(month, options.anchorDay ?? dayOfMonth(after));
  }
  if (interval === "quarterly") {
    const month = addMonths(monthOf(after), 3);
    return dueOn(month, options.anchorDay ?? dayOfMonth(after));
  }
  if (interval === "semimonthly") {
    const first = options.anchorDay ?? 15;
    const second = options.anchorDay2 ?? 31;
    const month = monthOf(after);
    const d1 = dueOn(month, first);
    const d2 = dueOn(month, second);
    if (after < d1) return d1;
    if (after < d2) return d2;
    return dueOn(addMonths(month, 1), first);
  }
  const month = addMonths(monthOf(after), 1);
  return dueOn(month, options.anchorDay ?? dayOfMonth(after));
}

/** Due dates for a stored schedule, from `start` through one interval after today. */
export function dueDatesFor(
  bill: BillSchedule & { start: string },
  today: string,
): string[] {
  const horizon = addDays(
    today,
    Math.max(INTERVAL_DAYS[bill.interval] * 2, 45),
  );
  const dates: string[] = [];
  let cursor = bill.start;
  if (
    bill.interval === "monthly" ||
    bill.interval === "quarterly" ||
    bill.interval === "yearly"
  )
    cursor = dueOn(
      monthOf(bill.start),
      bill.anchorDay ?? dayOfMonth(bill.start),
    );
  if (bill.interval === "semimonthly") {
    const month = monthOf(bill.start);
    const first = dueOn(month, bill.anchorDay ?? 15);
    cursor = first >= bill.start ? first : dueOn(month, bill.anchorDay2 ?? 31);
    if (cursor < bill.start)
      cursor = dueOn(addMonths(month, 1), bill.anchorDay ?? 15);
  }
  if (
    (bill.interval === "weekly" || bill.interval === "biweekly") &&
    bill.anchorDate
  )
    cursor = bill.anchorDate;
  let guard = 0;
  while (cursor <= horizon && guard++ < 800) {
    if (cursor >= bill.start) dates.push(cursor);
    const next = nextDueDate({
      interval: bill.interval,
      after: cursor,
      anchorDay: bill.anchorDay,
      anchorDay2: bill.anchorDay2,
      anchorDate: bill.anchorDate,
    });
    if (next <= cursor) break;
    cursor = next;
  }
  return dates;
}

export function probablyEnded(
  lastDate: string | null,
  interval: RecurringInterval,
  today: string,
): boolean {
  if (!lastDate) return false;
  return daysBetween(lastDate, today) > INTERVAL_DAYS[interval] * 2;
}

/** Whether a charge can be this bill's, at its occurrence's or its own amount. */
export function fitsAmount(
  actual: number,
  expected: number,
  billAmount: number,
  varying: boolean,
): boolean {
  if (Math.sign(actual) !== Math.sign(expected) && expected !== 0) return false;
  if (varying) return amountClose(actual, expected, true);
  if (
    amountClose(actual, expected, false) ||
    amountClose(actual, billAmount, false) ||
    actual === expected ||
    actual === billAmount
  )
    return true;
  const base = Math.max(Math.abs(expected), Math.abs(billAmount), 1);
  return Math.abs(actual - expected) / base <= 0.6;
}

/** Takes pairs best first, using each occurrence and transaction once. */
function takeBest<
  T extends {
    occurrenceId: string;
    transactionId: string;
    amount: number;
    days: number;
  },
>(pairs: T[], takenOcc: Set<string>, takenTx: Set<string>): T[] {
  pairs.sort(
    (a, b) =>
      a.amount - b.amount ||
      a.days - b.days ||
      compare(a.occurrenceId, b.occurrenceId) ||
      compare(a.transactionId, b.transactionId),
  );
  return pairs.filter((pair) => {
    if (takenOcc.has(pair.occurrenceId) || takenTx.has(pair.transactionId))
      return false;
    takenOcc.add(pair.occurrenceId);
    takenTx.add(pair.transactionId);
    return true;
  });
}

/**
 * Match every bill together. Closest amount, then closest date, then earlier
 * bill id. Each transaction and occurrence is used at most once.
 */
export function matchBills(
  bills: readonly MatchBill[],
  transactions: readonly RecurringTx[],
): { billId: string; occurrenceId: string; transactionId: string }[] {
  const eligible = eligibleTransactions(transactions);
  const byId = new Map(eligible.map((t) => [t.id, t]));
  const postedFor = new Map<string, RecurringTx>();
  for (const t of eligible)
    if (t.pendingTransactionId) postedFor.set(t.pendingTransactionId, t);

  const takenTx = new Set<string>();
  const takenOcc = new Set<string>();
  const matches: {
    billId: string;
    occurrenceId: string;
    transactionId: string;
  }[] = [];

  const byMerchant = new Map<string, RecurringTx[]>();
  for (const t of eligible) {
    const key = merchantKey(t.merchant);
    const list = byMerchant.get(key);
    if (list) list.push(t);
    else byMerchant.set(key, [t]);
  }
  for (const list of byMerchant.values())
    list.sort((a, b) => compare(a.date, b.date));

  const ordered = [...bills].sort((a, b) => compare(a.id, b.id));
  for (const bill of ordered) {
    for (const occurrence of bill.occurrences) {
      if (occurrence.skipped || !occurrence.matchedTransactionId) continue;
      const current = byId.get(occurrence.matchedTransactionId);
      const posted = postedFor.get(occurrence.matchedTransactionId);
      const keep = current ?? posted;
      if (!keep || takenTx.has(keep.id)) continue;
      matches.push({
        billId: bill.id,
        occurrenceId: occurrence.id,
        transactionId: keep.id,
      });
      takenTx.add(keep.id);
      takenOcc.add(occurrence.id);
    }
  }

  type Pair = {
    billId: string;
    occurrenceId: string;
    transactionId: string;
    amount: number;
    days: number;
  };
  const pairs: Pair[] = [];
  for (const bill of ordered) {
    const key = merchantKey(bill.merchant);
    const window = MATCH_WINDOW_DAYS[bill.interval];
    const related = byMerchant.get(key) ?? [];
    for (const occurrence of bill.occurrences) {
      if (occurrence.skipped || takenOcc.has(occurrence.id)) continue;
      const from = addDays(occurrence.dueDate, -window);
      const to = addDays(occurrence.dueDate, window);
      let low = 0;
      let high = related.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (related[mid]!.date < from) low = mid + 1;
        else high = mid;
      }
      for (let i = low; i < related.length && related[i]!.date <= to; i++) {
        const t = related[i]!;
        if (takenTx.has(t.id)) continue;
        const days = Math.abs(daysBetween(occurrence.dueDate, t.date));
        if (
          !fitsAmount(
            t.amountCents,
            occurrence.amountCents,
            bill.amountCents,
            bill.varying,
          )
        )
          continue;
        pairs.push({
          billId: bill.id,
          occurrenceId: occurrence.id,
          transactionId: t.id,
          amount: Math.abs(t.amountCents - occurrence.amountCents),
          days,
        });
      }
    }
  }
  // Occurrence ids are unique across bills; an earlier id wins a tie.
  for (const { billId, occurrenceId, transactionId } of takeBest(
    pairs,
    takenOcc,
    takenTx,
  ))
    matches.push({ billId, occurrenceId, transactionId });
  return matches;
}

export function creditFits(t: RecurringTx): boolean {
  if (t.amountCents <= 0 || t.deleted || t.voided) return false;
  if (t.refundOf) return false;
  return (
    // "Spending" said of money in: a share of a bill, paid back.
    t.userType === "regular" ||
    t.ruleType === "regular" ||
    t.plaidPrimary === "INCOME" ||
    t.plaidPrimary === "TRANSFER_IN" ||
    t.userType === "income" ||
    t.userType === "transfer"
  );
}

export function matchCredits(
  occurrences: readonly MatchableOccurrence[],
  transactions: readonly RecurringTx[],
  windowDays = 5,
): { occurrenceId: string; transactionId: string }[] {
  const credits = transactions.filter(creditFits);
  const takenTx = new Set<string>();
  const takenOcc = new Set<string>();
  const matches: { occurrenceId: string; transactionId: string }[] = [];
  type Pair = {
    occurrenceId: string;
    transactionId: string;
    amount: number;
    days: number;
  };
  const pairs: Pair[] = [];
  for (const occurrence of occurrences) {
    if (occurrence.skipped) continue;
    if (occurrence.matchedTransactionId) {
      const keep = credits.find(
        (t) => t.id === occurrence.matchedTransactionId,
      );
      if (keep) {
        matches.push({
          occurrenceId: occurrence.id,
          transactionId: keep.id,
        });
        takenTx.add(keep.id);
        takenOcc.add(occurrence.id);
        continue;
      }
    }
    for (const t of credits) {
      const days = Math.abs(daysBetween(occurrence.dueDate, t.date));
      if (days > windowDays) continue;
      if (!amountClose(t.amountCents, occurrence.amountCents, false)) continue;
      pairs.push({
        occurrenceId: occurrence.id,
        transactionId: t.id,
        amount: Math.abs(t.amountCents - occurrence.amountCents),
        days,
      });
    }
  }
  for (const { occurrenceId, transactionId } of takeBest(
    pairs,
    takenOcc,
    takenTx,
  ))
    matches.push({ occurrenceId, transactionId });
  return matches;
}
