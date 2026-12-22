import { BankError } from "./errors.ts";

/**
 * Days of transaction history asked of every bank. It is fixed at the first
 * link and cannot be raised later, so no caller can choose it. The Plaid
 * connector must also send it on a first `/transactions/sync`.
 */
export const HISTORY_DAYS = 730;

export type Product = "bank" | "investment";

export interface LinkOptions {
  transactions: { days_requested: typeof HISTORY_DAYS };
  products?: ("transactions" | "investments")[];
  optional_products?: ("transactions" | "investments" | "liabilities")[];
  update?: { account_selection_enabled: true };
}

/** The product part of a link token request, for a new link or a repair. */
export function linkOptions(mode: Product | "repair"): LinkOptions {
  const transactions = { days_requested: HISTORY_DAYS } as const;
  if (mode === "repair")
    return { transactions, update: { account_selection_enabled: true } };
  if (mode === "bank")
    return {
      transactions,
      products: ["transactions"],
      optional_products: ["investments", "liabilities"],
    };
  if (mode === "investment")
    return {
      transactions,
      products: ["investments"],
      optional_products: ["transactions", "liabilities"],
    };
  throw new BankError("refused");
}
