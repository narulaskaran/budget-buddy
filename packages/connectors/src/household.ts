import {
  addMonths,
  daysInMonth,
  monthOf,
  plaidAmountToCents,
  plaidBalanceToCents,
  decimalToCents,
  type AccountKind,
} from "@budget-buddy/domain";
import type { Row, BankAccount, Activity, Holding, Security } from "./bank.ts";

const accounts: Record<string, [AccountKind, string, number]> = {
  checking: ["checking", "Everyday checking", 4600],
  savings: ["savings", "Rainy day savings", 8200],
  daily: ["credit", "Everyday card", 0],
  travel: ["credit", "Travel card", 0],
  loan: ["loan", "Education loan", 12400],
  fund: ["investment", "Brokerage", 15000],
  foreign: ["checking", "Travel wallet", 350],
};
export type Options = { today: string; seed: number; size?: number };
export function purchase(
  id: string,
  date: string,
  accountId: string,
  merchant: string,
  amount: number,
  primary: string,
  pending = false,
  link?: string,
): Row {
  const detailed =
    primary === "CARD"
      ? "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"
      : primary + "_OTHER";
  const category = primary === "CARD" ? "LOAN_PAYMENTS" : primary;
  const raw = {
    transaction_id: id,
    date,
    account_id: accountId,
    name: merchant,
    amount,
    pending,
    pending_transaction_id: link ?? null,
    personal_finance_category: { primary: category, detailed },
  };
  return {
    raw,
    id,
    date,
    accountId,
    merchant,
    description: raw.name,
    amountCents: plaidAmountToCents(amount),
    pending,
    categoryId: null,
    plaidPrimary: category,
    plaidDetailed: detailed,
    ...(link ? { pendingTransactionId: link } : {}),
  };
}

export function household({ today, seed, size }: Options) {
  const month = monthOf(today);
  if (!Number.isSafeInteger(seed)) throw new Error("Invalid seed");
  let state = seed >>> 0;
  function vary(base: number, range: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return base + (state % range) / 100;
  }
  const rows: Row[] = [];
  const activities: Activity[] = [];
  const opening: Record<string, number> = {};
  for (const [id, [kind, , current]] of Object.entries(accounts))
    opening[id] = plaidBalanceToCents(current, kind)!;
  const balances = { ...opening };
  const daily: Record<string, Record<string, number>> = {};
  let shares = 100;
  function invest(
    date: string,
    type: string,
    amount: number,
    quantity: number,
  ) {
    const id = date + type;
    const raw = {
      investment_transaction_id: id,
      date,
      type,
      quantity,
      amount,
      account_id: "fund",
      security_id: "index",
    };
    const amountCents = plaidAmountToCents(amount);
    activities.push({
      raw,
      id,
      date,
      type,
      quantity,
      amountCents,
      accountId: "fund",
      securityId: "index",
      currency: "USD",
      feesCents: null,
      subtype: type === "cash" ? "dividend" : null,
    });
    shares += quantity;
    balances.fund += amountCents + quantity * 10000;
  }
  function record(row: Row) {
    rows.push(row);
    if (!row.pending) balances[row.accountId] += row.amountCents;
  }
  for (let i = 0; i < 24; i++) {
    const period = addMonths(month, i - 23);
    const season = Number(period.slice(5));
    for (let day = 1; day <= daysInMonth(period); day++) {
      const date = period + "-" + String(day).padStart(2, "0");
      if (date > today) break;
      function pay(
        merchant: string,
        amount: number,
        category: string,
        account = "checking",
      ) {
        record(
          purchase(
            date + "-" + merchant + "-" + account,
            date,
            account,
            merchant,
            amount,
            category,
          ),
        );
      }
      function move(to: string, amount: number, card = false) {
        pay(to, amount, card ? "CARD" : "TRANSFER_OUT");
        pay(to, -amount, card ? "CARD" : "TRANSFER_IN", to);
      }
      if (day === 1 || day === 15)
        pay("Payroll", i < 12 ? -2120 : -2250, "INCOME");
      if (day === 2)
        pay("Apartment rent", i >= 21 ? 2000 : 1000, "RENT_AND_UTILITIES");
      if (i >= 21 && day === 3) pay("Roommate", -1000, "TRANSFER_IN");
      if (day === 5)
        pay(
          "Electric service",
          vary([1, 2, 7, 8, 12].includes(season) ? 135 : 65, 2400),
          "RENT_AND_UTILITIES",
        );
      if (day === 6)
        pay(
          "Film subscription",
          i < 16 ? 12.99 : 16.99,
          "ENTERTAINMENT",
          "daily",
        );
      if (day === 8) {
        pay("Education loan", 265, "LOAN_PAYMENTS");
        pay("Education loan", -265, "LOAN_PAYMENTS", "loan");
      }
      if (day === 10)
        for (const card of ["daily", "travel"])
          if (balances[card] < 0) move(card, -balances[card] / 100, true);
      if (day === 12) pay("Transit pass", 89, "TRANSPORTATION");
      if (day === 16) move("savings", 1400);
      if (day === 18) invest(date, "buy", 100, 1);
      if (day === 21 && season % 3 === 0) invest(date, "cash", -56.25, 0);
      if (day === 22) invest(date, "fee", 2, 0);
      if (day % 7 === 4)
        pay("Produce market", vary(78, 5300), "FOOD_AND_DRINK", "daily");
      if (day % 7 === 6)
        pay("Neighborhood kitchen", vary(32, 3700), "FOOD_AND_DRINK", "daily");
      if (day % 3 !== 0)
        pay("Corner coffee", vary(4, 240), "FOOD_AND_DRINK", "daily");
      if (day === 19)
        pay(
          "Household and groceries",
          vary(127, 6000),
          "GENERAL_MERCHANDISE",
          "daily",
        );
      if (day === 20 && season === 7)
        pay("Lakeside cabins", 720, "TRAVEL", "travel");
      if (day === 11 && season === 12)
        pay("Holiday gifts", 415, "GENERAL_MERCHANDISE", "travel");
      if (day === 14 && season % 3 === 0)
        pay("Rail tickets", 132, "TRAVEL", "travel");
      if (day === 17 && season === 7)
        pay("Station kiosk", 12, "FOOD_AND_DRINK", "foreign");
      // Returns from two orders, plus two unresolved person-to-person payments.
      if (i === 7 && day === 4) pay("Shoe outlet", 86, "GENERAL_MERCHANDISE");
      if (i === 7 && day === 13) pay("Shoe outlet", -86, "GENERAL_MERCHANDISE");
      if (i === 17 && day === 9)
        pay("Home supplies", 218, "GENERAL_MERCHANDISE");
      if (i === 17 && [14, 21].includes(day))
        pay("Home supplies", day === 14 ? -28 : -60, "GENERAL_MERCHANDISE");
      if (i === 21 && day === 8) pay("Group dinner", 54, "TRANSFER_OUT");
      if (i === 22 && day === 12) pay("Trip share", -78, "TRANSFER_IN");
      daily[date] = { ...balances };
    }
  }
  record(purchase("tip", today, "daily", "Bistro", 42, "FOOD_AND_DRINK", true));
  record(
    purchase("hold", today, "travel", "Fuel pump", 75, "TRANSPORTATION", true),
  );
  record(
    purchase(
      "order",
      today,
      "daily",
      "Department store",
      119.99,
      "GENERAL_MERCHANDISE",
    ),
  );
  if (size !== undefined) {
    if (!Number.isSafeInteger(size) || size < rows.length)
      throw new Error("Invalid stress size");
    while (rows.length < size)
      record(
        purchase(
          "visit" + rows.length,
          today,
          "checking",
          "Corner coffee",
          1,
          "FOOD_AND_DRINK",
        ),
      );
  }
  const securities: Security[] = [
    {
      id: "index",
      name: "Broad market fund",
      ticker: null,
      raw: { security_id: "index", name: "Broad market fund" },
    },
  ];
  const holdings: Holding[] = [
    {
      accountId: "fund",
      securityId: "index",
      quantity: shares,
      valueCents: decimalToCents(shares * 100),
      priceCents: 10000,
      currency: "USD",
      asOf: today,
      raw: {
        account_id: "fund",
        security_id: "index",
        quantity: shares,
        institution_price: 100,
        institution_value: shares * 100,
      },
    },
  ];
  function snapshot(delta: Record<string, number> = {}): BankAccount[] {
    return Object.entries(accounts).map(([id, [kind, name]], index) => {
      const currency = id === "foreign" ? "CAD" : "USD";
      const mask = String(3100 + index);
      const current =
        (balances[id] + (delta[id] ?? 0)) /
        (kind === "credit" || kind === "loan" ? -100 : 100);
      return {
        id,
        name,
        mask,
        kind,
        currency,
        asOf: today,
        balanceCents: plaidBalanceToCents(current, kind),
        raw: {
          account_id: id,
          name,
          mask,
          balances: { current, iso_currency_code: currency },
        },
      };
    });
  }
  daily[today] = { ...balances };
  return { daily, rows, opening, snapshot, activities, securities, holdings };
}
