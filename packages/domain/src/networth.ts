// Net worth is the sum of account balances. Holdings are never added to it.
import { CURRENCY } from "./ledger.ts";
import { indexById } from "./order.ts";
import type { Account } from "./types.ts";

export interface NetWorth {
  totalCents: number;
  /** Left out because the balance is unknown. */
  unknownAccountIds: string[];
  /** Left out because they are not in USD. */
  foreignAccountIds: string[];
}

export function netWorth(accounts: readonly Account[]): NetWorth {
  const result: NetWorth = {
    totalCents: 0,
    unknownAccountIds: [],
    foreignAccountIds: [],
  };
  for (const account of indexById(accounts, "account").values()) {
    if (account.currency !== CURRENCY)
      result.foreignAccountIds.push(account.id);
    else if (account.balanceCents === null)
      result.unknownAccountIds.push(account.id);
    else result.totalCents += account.balanceCents;
  }
  return result;
}
