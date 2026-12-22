// The demo household, read only through the connector, as the app will see it.
import { beforeAll, describe, expect, it } from "vitest";
import {
  addMonths,
  daysBetween,
  monthSummary,
  typeTransactions,
  type Facts,
  type Typing,
} from "@budget-buddy/domain";
import type {
  BankAccount,
  BankTransaction,
  InvestmentHistory,
  MockBank,
  Portfolio,
} from "../src/index.ts";
import { added, open, pull, signal, TODAY } from "./helpers.ts";

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

async function read(today: string, seed: number) {
  const { bank, connector, token } = await open({ today, seed });
  const rows = added((await pull(connector, token)).pages).sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
  const accounts = await connector.accounts(token, signal);
  const facts: Facts = {
    accounts: accounts.map((a) => ({
      id: a.providerAccountId,
      kind: a.kind,
      currency: a.currency,
      balanceCents: a.balanceCents,
    })),
    transactions: rows.map((r) => ({
      id: r.providerId,
      accountId: r.providerAccountId,
      date: r.date,
      amountCents: r.amountCents,
      merchant: r.merchant,
      pending: r.pending,
      categoryId: null,
      plaidPrimary: r.plaidPrimary!,
      plaidDetailed: r.plaidDetailed!,
    })),
    groups: [],
    categories: [],
    splits: [],
    baselines: [],
    overrides: [],
    rollovers: [],
    occurrences: [],
  };
  return {
    bank,
    connector,
    token,
    rows,
    accounts,
    facts,
    typings: typeTransactions(facts),
    portfolio: await connector.holdings(token, signal),
    invested: await connector.investmentHistory(token, today, signal),
  };
}

interface Data {
  bank: MockBank;
  rows: BankTransaction[];
  accounts: BankAccount[];
  facts: Facts;
  typings: Map<string, Typing>;
  portfolio: Portfolio;
  invested: InvestmentHistory;
}

/** Balance of each account at the end of each day that has a posted row. */
function dailyBalances({ bank, rows }: Data) {
  const running = { ...bank.opening.balanceCents };
  const days = new Map<string, Record<string, number>>();
  for (const row of rows) {
    if (row.pending) continue;
    running[row.providerAccountId]! += row.amountCents;
    days.set(row.date, { ...running });
  }
  return days;
}

const spendAndIncome = (data: Data, month: string) => ({
  spend: monthSummary(data.facts, { asOf: TODAY, month }).netSpendCents,
  income: sum(
    data.rows
      .filter(
        (r) =>
          r.date.startsWith(month) &&
          data.typings.get(r.providerId)!.type === "income",
      )
      .map((r) => r.amountCents),
  ),
});

/** The months the history covers whole. */
const fullMonths = Array.from({ length: 23 }, (_, i) =>
  addMonths("2025-01", i),
);

describe.each([1, 7, 1234])("household, seed %i", (seed) => {
  let data: Data;
  beforeAll(async () => {
    data = await read(TODAY, seed);
  });
  const named = (merchant: string) =>
    data.rows.filter((r) => r.merchant === merchant);

  it("covers 730 days across seven kinds of account", () => {
    expect(daysBetween(data.rows[0]!.date, TODAY)).toBeGreaterThanOrEqual(725);
    expect(daysBetween(data.rows[0]!.date, TODAY)).toBeLessThanOrEqual(730);
    expect(data.rows.at(-1)!.date).toBe(TODAY);
    expect(data.accounts.map((a) => [a.kind, a.currency])).toEqual([
      ["checking", "USD"],
      ["savings", "USD"],
      ["credit", "USD"],
      ["credit", "USD"],
      ["loan", "USD"],
      ["investment", "USD"],
      ["checking", "EUR"],
    ]);
    const months = new Set(data.rows.map((r) => r.date.slice(0, 7)));
    expect(months.size).toBe(25);
  });

  it("has balances that agree with the transactions on every day", () => {
    const days = dailyBalances(data);
    const last = [...days.values()].at(-1)!;
    for (const account of data.accounts)
      if (account.kind !== "investment")
        expect(last[account.providerAccountId]).toBe(account.balanceCents);
    let previous = data.bank.opening.balanceCents;
    let month = "";
    const owed: Record<string, number> = {};
    let payments = 0;
    for (const [date, balance] of days) {
      for (const id of ["acc-checking", "acc-savings", "acc-wallet"])
        expect(balance[id], `${id} ${date}`).toBeGreaterThanOrEqual(0);
      for (const id of ["acc-everyday", "acc-travel", "acc-loan"])
        expect(balance[id], `${id} ${date}`).toBeLessThanOrEqual(0);
      // What a card owes at the end of the 1st is what gets paid.
      if (date.slice(0, 7) !== month) {
        month = date.slice(0, 7);
        for (const id of ["acc-everyday", "acc-travel"])
          owed[id] = date.endsWith("-01") ? balance[id]! : previous[id]!;
      }
      for (const row of data.rows) {
        if (row.date !== date || row.merchant !== "Card payment received")
          continue;
        if (date < "2025-01") continue;
        expect(row.amountCents, row.providerId).toBe(
          -owed[row.providerAccountId]!,
        );
        payments += 1;
      }
      previous = balance;
    }
    expect(payments).toBeGreaterThan(35);
  });

  it("has a brokerage that adds up from its trades", () => {
    const { opening } = data.bank;
    const cash =
      opening.brokerage.cashCents +
      sum(data.invested.transactions.map((t) => t.amountCents));
    const shares = { ...opening.brokerage.shares };
    let running = opening.brokerage.cashCents;
    for (const t of data.invested.transactions) {
      running += t.amountCents;
      expect(running).toBeGreaterThanOrEqual(0);
      if (t.providerSecurityId! in shares)
        shares[t.providerSecurityId!]! += Number(t.quantity);
    }
    for (const holding of data.portfolio.holdings) {
      if (holding.providerSecurityId === "sec-cash") {
        expect(holding.valueCents).toBe(cash);
        continue;
      }
      expect(Number(holding.quantity)).toBeCloseTo(
        shares[holding.providerSecurityId]!,
        4,
      );
      expect(holding.valueCents).toBeCloseTo(
        Number(holding.quantity) * holding.priceCents!,
        -1,
      );
    }
    const account = data.accounts.find((a) => a.kind === "investment")!;
    expect(account.balanceCents).toBe(
      sum(data.portfolio.holdings.map((h) => h.valueCents!)),
    );
    const kinds = new Set(data.invested.transactions.map((t) => t.subtype));
    for (const kind of ["contribution", "buy", "sell", "dividend"])
      expect(kinds).toContain(kind);
    expect(kinds).toContain("account fee");
    for (const t of data.invested.transactions) {
      if (t.subtype === "dividend") expect(t.amountCents).toBeGreaterThan(0);
      if (t.type === "fee") expect(t.amountCents).toBeLessThan(0);
      if (t.type === "buy") expect(t.amountCents).toBeLessThan(0);
      if (t.type === "sell") expect(Number(t.quantity)).toBeLessThan(0);
    }
  });

  it("pairs transfers and card payments", () => {
    for (const row of data.rows) {
      const typing = data.typings.get(row.providerId)!;
      if (
        /^(Card payment|Transfer (to|from) (rainy|every))/.test(row.merchant)
      ) {
        expect(typing.type).toBe("transfer");
        expect(typing.pairedWith, row.providerId).toBeTruthy();
      }
    }
    // Both sides of the loan payment: spent once.
    for (const row of named("Student Loan Payment"))
      expect(data.typings.get(row.providerId)!.type).toBe(
        row.amountCents > 0 ? "transfer" : "regular",
      );
  });

  it("has refunds that find their purchases: full, partial and several", () => {
    const refunds = data.rows.filter(
      (r) => data.typings.get(r.providerId)!.reason === "refund",
    );
    const by = new Map<string, number[]>();
    for (const refund of refunds) {
      const purchase = data.rows.find(
        (r) => r.providerId === data.typings.get(refund.providerId)!.refundOf,
      )!;
      expect(purchase.merchant).toBe(refund.merchant);
      const key = purchase.merchant;
      by.set(key, [
        ...(by.get(key) ?? []),
        refund.amountCents / -purchase.amountCents,
      ]);
    }
    expect(by.get("Shoe Outlet")).toEqual([1]);
    expect(by.get("Department Store")).toHaveLength(1);
    expect(by.get("Department Store")![0]).toBeLessThan(1);
    expect(by.get("Home Supplies")).toHaveLength(2);
    // Every inflow on a card that is not a payment is one of them.
    expect(refunds).toHaveLength(4);
  });

  it("leaves a few things to review, not dozens", () => {
    const review = data.rows.filter(
      (r) => data.typings.get(r.providerId)!.needsReview,
    );
    expect(review).toHaveLength(10);
    expect(review.filter((r) => r.merchant === "Roommate")).toHaveLength(6);
    for (const r of review)
      expect(data.typings.get(r.providerId)!.reason).toBe("unpaired-transfer");
  });

  it("words only card purchases like card purchases", async () => {
    const { connector, token } = await open();
    const rows = added((await pull(connector, token)).pages);
    const income = rows.filter((row) => row.plaidPrimary === "INCOME");
    expect(income.length).toBeGreaterThan(24);
    for (const row of income)
      expect(row.description.endsWith(" POS")).toBe(false);
    expect(rows.some((row) => row.description.endsWith(" POS"))).toBe(true);
  });

  it("stays within its income", () => {
    let income = 0;
    let spend = 0;
    for (const month of fullMonths.slice(0, -1)) {
      const figures = spendAndIncome(data, month);
      expect(figures.spend, month).toBeGreaterThan(3_000_00);
      expect(figures.spend, month).toBeLessThan(figures.income);
      expect(figures.spend, month).toBeLessThan(6_000_00);
      income += figures.income;
      spend += figures.spend;
    }
    expect(spend).toBeGreaterThan(income * 0.6);
    expect(spend).toBeLessThan(income * 0.85);
  });

  it("tells a story: a raise, a dearer rent, a roommate, seasons", () => {
    const amounts = (merchant: string) => [
      ...new Set(named(merchant).map((r) => r.amountCents)),
    ];
    expect(amounts("Employer Payroll")).toEqual([272000, 290000]);
    expect(amounts("Apartment Rent")).toEqual([-215000, -226000]);
    expect(amounts("Film Streaming")).toEqual([-1399, -1549, -1799]);
    expect(amounts("Community Gym")).toEqual([-3900, -4400]);
    expect(amounts("Internet Provider")).toEqual([-6500, -7200]);
    expect(named("Roommate")).toHaveLength(6);
    expect(amounts("Roommate")).toEqual([113000]);
    const power = (month: string) =>
      -named("Power Company").find((r) => r.date.startsWith(month))!
        .amountCents;
    expect(power("2026-01")).toBeGreaterThan(power("2026-04") + 3000);
    const savings = named("Transfer from everyday checking");
    expect(savings.at(-1)!.amountCents).toBeGreaterThan(
      savings[0]!.amountCents * 2 - 1,
    );
    // The July holiday shows in the spending.
    expect(spendAndIncome(data, "2026-07").spend).toBeGreaterThan(
      spendAndIncome(data, "2026-06").spend + 200_00,
    );
  });

  it("has a busy merchant and purchases worth splitting", () => {
    expect(named("Corner Coffee").length).toBeGreaterThan(250);
    expect(
      named("Warehouse Club").filter((r) => r.amountCents <= -130_00).length,
    ).toBeGreaterThan(12);
    expect(named("Interest Paid").length).toBeGreaterThanOrEqual(23);
    expect(named("Tax Refund")).toHaveLength(2);
    expect(named("Person-to-person payment")).toHaveLength(3);
  });

  it("uses unique IDs and keeps every raw amount in Plaid's sign", () => {
    expect(new Set(data.rows.map((r) => r.providerId)).size).toBe(
      data.rows.length,
    );
    for (const row of data.rows) {
      expect(row.raw["amount"]).toBe(-row.amountCents / 100);
      expect(row.raw["transaction_id"]).toBe(row.providerId);
    }
    for (const a of data.accounts) {
      const current = (a.raw["balances"] as { current: number }).current;
      const debt = a.kind === "credit" || a.kind === "loan";
      expect(Math.round(current * 100)).toBe((debt ? -1 : 1) * a.balanceCents!);
    }
  });
});

it("keeps balances in step as the timeline plays", async () => {
  const { bank, connector, token } = await open();
  const first = await pull(connector, token);
  const rows = new Map(added(first.pages).map((r) => [r.providerId, r]));
  let cursor = first.cursor;
  const seen: number[] = [];
  for (let step = 0; step < 3; step++) {
    const next = await pull(connector, token, cursor);
    cursor = next.cursor;
    for (const page of next.pages) {
      for (const r of page.removed) {
        expect(rows.delete(r.providerId)).toBe(true);
      }
      for (const r of [...page.added, ...page.modified])
        rows.set(r.providerId, r);
    }
    for (const account of await connector.accounts(token, signal)) {
      if (account.kind === "investment") continue;
      const posted = [...rows.values()].filter(
        (r) => !r.pending && r.providerAccountId === account.providerAccountId,
      );
      expect(account.balanceCents, account.name).toBe(
        bank.opening.balanceCents[account.providerAccountId]! +
          sum(posted.map((r) => r.amountCents)),
      );
      if (account.providerAccountId === "acc-everyday")
        seen.push(account.balanceCents!);
    }
    bank.advance();
  }
  expect(new Set(seen).size).toBe(3);
});

it.each(["2026-01-01", "2026-03-09", "2028-02-29", "2027-07-31", "2027-01-04"])(
  "stays sound when today is %s",
  async (today) => {
    const data = await read(today, 3);
    expect(data.rows.at(-1)!.date).toBe(today);
    for (const [date, balance] of dailyBalances(data))
      for (const id of ["acc-checking", "acc-savings", "acc-wallet"])
        expect(balance[id], `${id} ${date}`).toBeGreaterThanOrEqual(0);
  },
);
