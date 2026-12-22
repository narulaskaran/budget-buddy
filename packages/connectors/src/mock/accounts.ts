// The household's accounts, at one bank. Money is integer cents.
import type { AccountKind } from "@budget-buddy/domain";

export type AccountKey =
  | "checking"
  | "savings"
  | "everyday"
  | "travel"
  | "loan"
  | "brokerage"
  | "wallet";

export interface HouseholdAccount {
  name: string;
  officialName: string;
  mask: string;
  kind: AccountKind;
  type: string;
  subtype: string;
  currency: string;
  /** Balance when the history starts. Debts are negative. */
  openingCents: number;
  limitCents?: number;
}

export const institution = { id: "ins_mock", name: "Demo Bank" };

export const accounts: Record<AccountKey, HouseholdAccount> = {
  checking: {
    name: "Everyday checking",
    officialName: "Standard Checking Account",
    mask: "3101",
    kind: "checking",
    type: "depository",
    subtype: "checking",
    currency: "USD",
    openingCents: 6_000_00,
  },
  savings: {
    name: "Rainy day savings",
    officialName: "Online Savings Account",
    mask: "3102",
    kind: "savings",
    type: "depository",
    subtype: "savings",
    currency: "USD",
    openingCents: 6_800_00,
  },
  everyday: {
    name: "Everyday card",
    officialName: "Cash Rewards Card",
    mask: "3103",
    kind: "credit",
    type: "credit",
    subtype: "credit card",
    currency: "USD",
    openingCents: -1_140_00,
    limitCents: 8_000_00,
  },
  travel: {
    name: "Travel card",
    officialName: "Travel Rewards Card",
    mask: "3104",
    kind: "credit",
    type: "credit",
    subtype: "credit card",
    currency: "USD",
    openingCents: -215_00,
    limitCents: 6_000_00,
  },
  loan: {
    name: "Student loan",
    officialName: "Education Loan",
    mask: "3105",
    kind: "loan",
    type: "loan",
    subtype: "student",
    currency: "USD",
    openingCents: -14_600_00,
  },
  brokerage: {
    name: "Brokerage",
    officialName: "Individual Investment Account",
    mask: "3106",
    kind: "investment",
    type: "investment",
    subtype: "brokerage",
    currency: "USD",
    openingCents: 0, // the holdings in portfolio.ts make up its balance
  },
  wallet: {
    name: "Travel wallet",
    officialName: "Euro Account",
    mask: "3107",
    kind: "checking",
    type: "depository",
    subtype: "checking",
    currency: "EUR",
    openingCents: 640_00,
  },
};
