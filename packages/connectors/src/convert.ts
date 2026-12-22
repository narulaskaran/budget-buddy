// The only place provider records become the app's types: Plaid's field names,
// signs and decimals in, cents out. The Plaid connector can use these too.
import {
  decimalToCents,
  monthOf,
  plaidAmountToCents,
  plaidBalanceToCents,
  type AccountKind,
} from "@budget-buddy/domain";
import type {
  BankAccount,
  BankTransaction,
  Holding,
  InvestmentTransaction,
  Security,
} from "./bank.ts";

export interface ProviderAccount {
  account_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  balances: {
    current: number | null;
    available: number | null;
    limit: number | null;
    iso_currency_code: string | null;
    unofficial_currency_code: string | null;
  };
}

export interface ProviderTransaction {
  transaction_id: string;
  account_id: string;
  date: string;
  name: string;
  original_description: string | null;
  merchant_name: string | null;
  amount: number;
  iso_currency_code: string | null;
  pending: boolean;
  pending_transaction_id: string | null;
  personal_finance_category: { primary: string; detailed: string } | null;
}

export interface ProviderSecurity {
  security_id: string;
  name: string | null;
  ticker_symbol: string | null;
  iso_currency_code: string | null;
  is_cash_equivalent: boolean | null;
}

export interface ProviderHolding {
  account_id: string;
  security_id: string;
  quantity: number | null;
  institution_price: number | null;
  institution_price_as_of: string | null;
  institution_value: number | null;
  cost_basis: number | null;
  iso_currency_code: string | null;
}

export interface ProviderInvestmentTransaction {
  investment_transaction_id: string;
  account_id: string;
  security_id: string | null;
  date: string;
  name: string;
  amount: number;
  quantity: number | null;
  price: number | null;
  fees: number | null;
  type: string;
  subtype: string | null;
  iso_currency_code: string | null;
}

const cents = (value: number | null): number | null =>
  value === null ? null : decimalToCents(value);

/** The same text, once it is known to be a real calendar date. */
function calendarDate(date: string): string {
  monthOf(date);
  return date;
}

/** A number as a plain decimal, never in exponent form. */
export function decimalText(value: number | null): string | null {
  if (value === null) return null;
  if (!Number.isFinite(value)) throw new Error(`Not a quantity: ${value}`);
  const [mantissa = "", exponent] = String(value).split("e");
  if (exponent === undefined) return mantissa;
  // Numbers print with an exponent only when very small or very large.
  const sign = value < 0 ? "-" : "";
  const [whole = "", fraction = ""] = mantissa.replace("-", "").split(".");
  const digits = whole + fraction;
  const point = whole.length + Number(exponent);
  return point <= 0
    ? `${sign}0.${"0".repeat(-point)}${digits}`
    : sign + digits.padEnd(point, "0");
}

const record = (value: object): Readonly<Record<string, unknown>> =>
  value as Record<string, unknown>;

export function toAccount(
  source: ProviderAccount,
  kind: AccountKind,
  asOf: string | null,
): BankAccount {
  const { balances } = source;
  return {
    providerAccountId: source.account_id,
    name: source.name,
    officialName: source.official_name,
    mask: source.mask,
    kind,
    currency:
      balances.iso_currency_code ?? balances.unofficial_currency_code ?? "XXX",
    balanceCents: plaidBalanceToCents(balances.current, kind),
    availableCents: cents(balances.available),
    creditLimitCents: cents(balances.limit),
    asOf,
    raw: record(source),
  };
}

/** The first that says something. Banks send blank names too. */
const named = (...names: (string | null | undefined)[]) =>
  names.find((name) => name?.trim()) ?? "Unknown";

export function toTransaction(source: ProviderTransaction): BankTransaction {
  const category = source.personal_finance_category;
  return {
    providerId: source.transaction_id,
    providerAccountId: source.account_id,
    date: calendarDate(source.date),
    amountCents: plaidAmountToCents(source.amount),
    merchant: named(source.merchant_name, source.name),
    description: named(source.original_description, source.name),
    pending: source.pending,
    pendingProviderId: source.pending_transaction_id,
    plaidPrimary: category?.primary ?? null,
    plaidDetailed: category?.detailed ?? null,
    raw: record(source),
  };
}

export const toSecurity = (source: ProviderSecurity): Security => ({
  providerSecurityId: source.security_id,
  name: source.name,
  ticker: source.ticker_symbol,
  currency: source.iso_currency_code,
  cashEquivalent: source.is_cash_equivalent ?? false,
  raw: record(source),
});

export const toHolding = (source: ProviderHolding): Holding => ({
  providerAccountId: source.account_id,
  providerSecurityId: source.security_id,
  quantity: decimalText(source.quantity),
  priceCents: cents(source.institution_price),
  valueCents: cents(source.institution_value),
  costBasisCents: cents(source.cost_basis),
  currency: source.iso_currency_code,
  asOf:
    source.institution_price_as_of === null
      ? null
      : calendarDate(source.institution_price_as_of),
  raw: record(source),
});

export const toInvestmentTransaction = (
  source: ProviderInvestmentTransaction,
): InvestmentTransaction => ({
  providerId: source.investment_transaction_id,
  providerAccountId: source.account_id,
  providerSecurityId: source.security_id,
  date: calendarDate(source.date),
  name: source.name,
  amountCents: plaidAmountToCents(source.amount),
  quantity: decimalText(source.quantity),
  priceCents: cents(source.price),
  feesCents: cents(source.fees),
  type: source.type,
  subtype: source.subtype,
  currency: source.iso_currency_code,
  raw: record(source),
});
