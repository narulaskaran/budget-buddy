// The household as a provider would send it: Plaid's field names, signs and
// decimals. The connector converts these like any other provider's records.
import type { AccountKind } from "@budget-buddy/domain";
import type { ProviderAccount, ProviderTransaction } from "../convert.ts";
import { accounts, type AccountKey } from "./accounts.ts";
import type { Entry } from "./ledger.ts";

/** `suffix` tells a second connection's IDs from the first's. */
export const accountId = (key: AccountKey, suffix: string): string =>
  `acc-${key}${suffix}`;

/** Dollars, signed as money leaving: `0 - cents` never gives -0. */
const outward = (cents: number): number => (0 - cents) / 100;

export function transactionRecord(
  entry: Entry,
  suffix: string,
): ProviderTransaction {
  const [primary, detail] = entry.category.split("/") as [string, string];
  // Banks name no merchant on money moved between accounts and people.
  const moved = /^(TRANSFER|LOAN)/.test(primary);
  // Only a card purchase reads like one: payroll and interest do not.
  const swiped = !moved && primary !== "INCOME";
  const name = swiped ? `${entry.merchant.toUpperCase()} POS` : entry.merchant;
  return {
    transaction_id: entry.id + suffix,
    account_id: accountId(entry.account, suffix),
    date: entry.date,
    name,
    original_description: name,
    merchant_name: moved ? null : entry.merchant,
    amount: outward(entry.cents),
    iso_currency_code: accounts[entry.account].currency,
    pending: entry.pending,
    pending_transaction_id: entry.replaces ? entry.replaces + suffix : null,
    personal_finance_category: {
      primary,
      detailed: `${primary}_${detail}`,
    },
  };
}

function accountRecord(
  key: AccountKey,
  suffix: string,
  currentCents: number,
  pendingCents: number,
  cashCents: number,
): ProviderAccount {
  const account = accounts[key];
  const debt = account.kind === "credit" || account.kind === "loan";
  const available = {
    checking: currentCents + pendingCents,
    savings: currentCents + pendingCents,
    credit: (account.limitCents ?? 0) + currentCents + pendingCents,
    investment: cashCents,
  }[account.kind as "checking" | "savings" | "credit" | "investment"];
  return {
    account_id: accountId(key, suffix),
    name: account.name,
    official_name: account.officialName,
    mask: account.mask,
    type: account.type,
    subtype: account.subtype,
    balances: {
      current: debt ? outward(currentCents) : currentCents / 100,
      available: available === undefined ? null : available / 100,
      limit: account.limitCents === undefined ? null : account.limitCents / 100,
      iso_currency_code: account.currency,
      unofficial_currency_code: null,
    },
  };
}

/** Every account record, its balances worked out from the rows. */
export function accountRecords(
  rows: readonly Entry[],
  suffix: string,
  brokerage: { balanceCents: number; cashCents: number },
): { kind: AccountKind; record: ProviderAccount }[] {
  const keys = Object.keys(accounts) as AccountKey[];
  const posted = {} as Record<AccountKey, number>;
  const pending = {} as Record<AccountKey, number>;
  for (const key of keys) {
    posted[key] = accounts[key].openingCents;
    pending[key] = 0;
  }
  for (const row of rows)
    (row.pending ? pending : posted)[row.account] += row.cents;
  posted.brokerage = brokerage.balanceCents;
  return keys.map((key) => ({
    kind: accounts[key].kind,
    record: accountRecord(
      key,
      suffix,
      posted[key],
      pending[key],
      brokerage.cashCents,
    ),
  }));
}
