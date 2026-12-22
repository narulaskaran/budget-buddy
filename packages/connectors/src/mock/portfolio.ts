// The brokerage: regular contributions, dividends, a fee each quarter and the
// odd sale. Its balance is its holdings, cash among them.
import { addMonths, monthOf } from "@budget-buddy/domain";
import type {
  ProviderHolding,
  ProviderInvestmentTransaction,
  ProviderSecurity,
} from "../convert.ts";
import { lumpSum } from "./events.ts";
import { between } from "./random.ts";

/** Shares are counted in ten-thousandths, so they stay whole numbers. */
const SHARE = 10_000;

const funds = {
  stock: {
    id: "sec-stock-index",
    name: "Total Market Index Fund",
    ticker: "DEMOX",
    baseCents: 92_00,
    stepCents: 72,
    noiseCents: 320,
    opening: 58 * SHARE,
    openingCostCents: 4_700_00,
  },
  bond: {
    id: "sec-bond-index",
    name: "Bond Index Fund",
    ticker: "DEMOB",
    baseCents: 48_00,
    stepCents: 9,
    noiseCents: 60,
    opening: 40 * SHARE,
    openingCostCents: 1_960_00,
  },
};
type Fund = keyof typeof funds;
const CASH = "sec-cash";
const OPENING_CASH_CENTS = 180_00;

export const securities: ProviderSecurity[] = [
  ...Object.values(funds).map((fund) => ({
    security_id: fund.id,
    name: fund.name,
    ticker_symbol: fund.ticker,
    iso_currency_code: "USD",
    is_cash_equivalent: false,
  })),
  {
    security_id: CASH,
    name: "Cash",
    ticker_symbol: null,
    iso_currency_code: "USD",
    is_cash_equivalent: true,
  },
];

/** A fund's price in a month: a slow climb with some wobble. */
function priceCents(seed: number, name: Fund, month: string): number {
  const fund = funds[name];
  const [year, number] = month.split("-").map(Number);
  const age = (year! - 2020) * 12 + number!;
  const noise = between(seed, `price ${name} ${month}`, [
    -fund.noiseCents,
    fund.noiseCents,
  ]);
  return fund.baseCents + fund.stepCents * age + noise;
}

export interface Portfolio {
  transactions: ProviderInvestmentTransaction[];
  holdings: ProviderHolding[];
  balanceCents: number;
  /** What it held when the history starts. */
  opening: { cashCents: number; shares: Record<string, number> };
}

export function portfolio(
  seed: number,
  start: string,
  today: string,
  accountId: string,
  anchor = today,
): Portfolio {
  const transactions: ProviderInvestmentTransaction[] = [];
  const shares = { stock: funds.stock.opening, bond: funds.bond.opening };
  const cost = {
    stock: funds.stock.openingCostCents,
    bond: funds.bond.openingCostCents,
  };
  let cash = OPENING_CASH_CENTS;

  /** `cents` is money into the account's cash; `units` shares gained. */
  function record(
    date: string,
    name: string,
    type: string,
    subtype: string,
    cents: number,
    fund?: Fund,
    units = 0,
  ): void {
    const price = fund ? priceCents(seed, fund, monthOf(date)) : null;
    transactions.push({
      investment_transaction_id: `inv-${date}-${subtype.replaceAll(" ", "-")}-${fund ?? "cash"}`,
      account_id: accountId,
      security_id: fund ? funds[fund].id : CASH,
      date,
      name,
      amount: -cents / 100,
      quantity: units / SHARE,
      price: price === null ? 1 : price / 100,
      fees: 0,
      type,
      subtype,
      iso_currency_code: "USD",
    });
    cash += cents;
    if (fund) shares[fund] += units;
  }
  function buy(date: string, fund: Fund, budget: number): void {
    const price = priceCents(seed, fund, monthOf(date));
    const units = Math.floor((budget * SHARE) / price);
    const spent = Math.round((units * price) / SHARE);
    cost[fund] += spent;
    record(date, `Buy ${funds[fund].name}`, "buy", "buy", -spent, fund, units);
  }

  const thisMonth = monthOf(today);
  for (
    let month = monthOf(start);
    month <= thisMonth;
    month = addMonths(month, 1)
  ) {
    const number = Number(month.slice(5));
    const on = (day: number): string | null => {
      const date = `${month}-${String(day).padStart(2, "0")}`;
      return date >= start && date <= today ? date : null;
    };
    // Taken from pay before it reaches checking.
    const paid = on(16);
    if (paid) {
      record(paid, "Payroll contribution", "cash", "contribution", 250_00);
      buy(paid, number % 3 === 0 ? "bond" : "stock", 250_00);
    }
    const extra = on(lumpSum.day);
    if (extra && month === addMonths(monthOf(anchor), -lumpSum.monthsAgo)) {
      record(extra, "Transfer from savings", "cash", "deposit", lumpSum.cents);
      buy(extra, "stock", lumpSum.cents);
    }
    const quarter = on(20);
    if (quarter && number % 3 === 0) {
      for (const fund of ["stock", "bond"] as const) {
        const perShare = fund === "stock" ? 41 : 33;
        const cents = Math.round((shares[fund] * perShare) / SHARE);
        record(
          quarter,
          `Dividend ${funds[fund].name}`,
          "cash",
          "dividend",
          cents,
          fund,
        );
      }
      record(quarter, "Account fee", "fee", "account fee", -6_00);
    }
    const rebalance = on(24);
    if (rebalance && month === addMonths(monthOf(anchor), -4)) {
      const price = priceCents(seed, "bond", month);
      const units = 6 * SHARE;
      cost.bond -= Math.round((cost.bond * units) / shares.bond);
      const got = Math.round((units * price) / SHARE);
      record(
        rebalance,
        `Sell ${funds.bond.name}`,
        "sell",
        "sell",
        got,
        "bond",
        -units,
      );
    }
  }

  const holdings: ProviderHolding[] = (["stock", "bond"] as const).map(
    (fund) => {
      const price = priceCents(seed, fund, thisMonth);
      return {
        account_id: accountId,
        security_id: funds[fund].id,
        quantity: shares[fund] / SHARE,
        institution_price: price / 100,
        institution_price_as_of: today,
        institution_value: Math.round((shares[fund] * price) / SHARE) / 100,
        cost_basis: cost[fund] / 100,
        iso_currency_code: "USD",
      };
    },
  );
  holdings.push({
    account_id: accountId,
    security_id: CASH,
    quantity: cash / 100,
    institution_price: 1,
    institution_price_as_of: today,
    institution_value: cash / 100,
    cost_basis: cash / 100,
    iso_currency_code: "USD",
  });
  const balanceCents = holdings.reduce(
    (sum, h) => sum + Math.round(h.institution_value! * 100),
    0,
  );
  return {
    transactions,
    holdings,
    balanceCents,
    opening: {
      cashCents: OPENING_CASH_CENTS,
      shares: {
        [funds.stock.id]: funds.stock.opening / SHARE,
        [funds.bond.id]: funds.bond.opening / SHARE,
      },
    },
  };
}
