// Turns the household description into transactions, one day at a time, so
// that card payments and interest follow from the balances.
import { daysInMonth, monthOf } from "@budget-buddy/domain";
import { addDays, weekday } from "../calendar.ts";
import { accounts, type AccountKey } from "./accounts.ts";
import {
  CARD_PAYMENT_DAY,
  CARD_STATEMENT_DAY,
  cards,
  holidayFund,
  lumpSum,
  oneOffs,
  salary,
  saving,
  SAVINGS_RATE_BP,
  yearly,
  type Purchase,
} from "./events.ts";
import { bills, habits, type Price } from "./household.ts";
import { between, chance } from "./random.ts";

export interface Entry {
  id: string;
  account: AccountKey;
  date: string;
  /** Money in positive. */
  cents: number;
  merchant: string;
  /** PRIMARY/DETAIL. */
  category: string;
  pending: boolean;
  /** On a posted row: the pending row it replaces. */
  replaces?: string;
}

export type NewEntry = Omit<Entry, "id" | "date" | "pending">;

export const CARD_PAYMENT = "LOAN_PAYMENTS/CREDIT_CARD_PAYMENT";

const slug = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, "-");

export function priceAt(price: Price, monthsAgo: number): number {
  const [first, ...changes] = price;
  let cents = first;
  for (const [since, to] of changes) if (monthsAgo <= since) cents = to;
  return cents;
}

/** Paydays of a month: the 15th and the last day, moved off weekends. */
function paydays(month: string): string[] {
  return [15, daysInMonth(month)].map((day) => {
    const date = `${month}-${String(day).padStart(2, "0")}`;
    const back = { 0: 2, 6: 1 }[weekday(date)] ?? 0;
    return addDays(date, -back);
  });
}

/**
 * Every posted transaction from `start` to `today`, in date order. "Months ago"
 * counts from `anchor`, so a later `today` only adds rows after it.
 */
export function postedHistory(
  seed: number,
  start: string,
  today: string,
  anchor = today,
): Entry[] {
  const entries: Entry[] = [];
  const counts = new Map<string, number>();
  const later = new Map<string, NewEntry[]>();
  const balance = {} as Record<AccountKey, number>;
  for (const key of Object.keys(accounts) as AccountKey[])
    balance[key] = accounts[key].openingCents;
  // What each card owed at its last statement and has not been sent yet.
  const statement: Partial<Record<AccountKey, number>> = {};

  let date = start;
  function post(row: NewEntry): void {
    const base = `tx-${date}-${row.account}-${slug(row.merchant)}`;
    const count = (counts.get(base) ?? 0) + 1;
    counts.set(base, count);
    const id = count === 1 ? base : `${base}-${count}`;
    entries.push({ ...row, id, date, pending: false });
    balance[row.account] += row.cents;
  }
  function on(day: string, row: NewEntry): void {
    if (day === date) return post(row);
    const rows = later.get(day);
    if (rows) rows.push(row);
    else later.set(day, [row]);
  }
  function transfer(from: AccountKey, to: AccountKey, cents: number): void {
    const out = `Transfer to ${accounts[to].name.toLowerCase()}`;
    const into = `Transfer from ${accounts[from].name.toLowerCase()}`;
    post({
      account: from,
      cents: -cents,
      merchant: out,
      category: "TRANSFER_OUT/ACCOUNT_TRANSFER",
    });
    post({
      account: to,
      cents,
      merchant: into,
      category: "TRANSFER_IN/ACCOUNT_TRANSFER",
    });
  }
  function buy({ refunds = [], ...purchase }: Purchase): void {
    const { account, merchant, category, cents } = purchase;
    post({ account, merchant, category, cents });
    for (const [days, back] of refunds)
      on(addDays(date, days), { account, merchant, category, cents: back });
  }

  const thisMonth = monthOf(anchor);
  const [thisYear, thisNumber] = thisMonth.split("-").map(Number);
  let paid: string[] = [];
  let paidMonth = "";
  for (; date <= today; date = addDays(date, 1)) {
    const month = monthOf(date);
    const [year, number] = month.split("-").map(Number);
    const monthsAgo = (thisYear! - year!) * 12 + thisNumber! - number!;
    const day = Number(date.slice(8));
    if (month !== paidMonth) [paidMonth, paid] = [month, paydays(month)];
    const key = (name: string): string => `${date} ${name}`;

    for (const row of later.get(date) ?? []) post(row);

    if (paid.includes(date))
      post({
        account: "checking",
        cents: priceAt(salary.price, monthsAgo),
        merchant: salary.merchant,
        category: "INCOME/WAGES",
      });

    for (const bill of bills) {
      if (bill.day !== day) continue;
      if (bill.since !== undefined && monthsAgo > bill.since) continue;
      const peak = bill.peak?.months.includes(number!)
        ? bill.peak.extraCents
        : 0;
      const vary = bill.varyCents
        ? between(seed, key(bill.merchant), [-bill.varyCents, bill.varyCents])
        : 0;
      post({
        account: bill.account,
        merchant: bill.merchant,
        category: bill.category,
        cents: priceAt(bill.price, monthsAgo) + peak + vary,
      });
    }

    const dayName = weekday(date);
    habits.forEach((habit, index) => {
      if (!habit.weekdays.includes(dayName)) return;
      if (chance(seed, key(`visit ${index}`)) >= habit.chance) return;
      post({
        account: habit.account,
        merchant: habit.merchant,
        category: habit.category,
        cents: between(seed, key(`amount ${index}`), habit.cents),
      });
    });

    for (const event of yearly)
      if (event.month === number && event.day === day) buy(event);
    for (const event of oneOffs)
      if (event.day === day && event.monthsAgo === monthsAgo) buy(event);

    if (day === saving.day)
      transfer("checking", "savings", priceAt(saving.price, monthsAgo));
    if (monthsAgo === lumpSum.monthsAgo && day === lumpSum.day)
      post({
        account: "savings",
        cents: -lumpSum.cents,
        merchant: "Transfer to brokerage",
        category: "TRANSFER_OUT/INVESTMENT_AND_RETIREMENT_FUNDS",
      });
    if (number === holidayFund.month && day === holidayFund.day)
      transfer("savings", "checking", holidayFund.cents);
    if (day === daysInMonth(month))
      post({
        account: "savings",
        cents: Math.round((balance.savings * SAVINGS_RATE_BP) / 120_000),
        merchant: "Interest Paid",
        category: "INCOME/INTEREST_EARNED",
      });

    // The first day of the history stands in for the statement before it.
    if (day === CARD_STATEMENT_DAY || date === start)
      for (const card of cards) statement[card] = -balance[card];
    if (day === CARD_PAYMENT_DAY)
      for (const card of cards) {
        const due = statement[card] ?? 0;
        if (due <= 0) continue;
        delete statement[card];
        const merchant = `Card payment to ${accounts[card].name.toLowerCase()}`;
        post({
          account: "checking",
          cents: -due,
          merchant,
          category: CARD_PAYMENT,
        });
        // The card's side can land a day or two after the money leaves.
        on(addDays(date, between(seed, key(card), [0, 2])), {
          account: card,
          cents: due,
          merchant: "Card payment received",
          category: CARD_PAYMENT,
        });
      }
  }
  return entries;
}
