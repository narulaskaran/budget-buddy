// Plaid decimals to stored cents. Plaid reports money leaving an account as
// positive; halves round away from zero.
import type { AmountConversion, BalanceConversion } from "./types.ts";

export const amountConversions: AmountConversion[] = [
  { name: "purchase", plaidAmount: 19.99, cents: -1999 },
  { name: "money in", plaidAmount: -500, cents: 50000 },
  { name: "zero", plaidAmount: 0, cents: 0 },
  { name: "binary float just below the value", plaidAmount: 0.29, cents: -29 },
  { name: "half cent", plaidAmount: 1.005, cents: -101 },
  { name: "negative half cent", plaidAmount: -1.005, cents: 101 },
  { name: "another half cent", plaidAmount: 2.675, cents: -268 },
  { name: "below half a cent", plaidAmount: 0.004999, cents: 0 },
  { name: "exponent notation", plaidAmount: 1e-7, cents: 0 },
  { name: "float sum noise", plaidAmount: 0.30000000000000004, cents: -30 },
  { name: "large", plaidAmount: 12345678.9, cents: -1234567890 },
];

export const balanceConversions: BalanceConversion[] = [
  {
    name: "checking unchanged",
    accountKind: "checking",
    plaidCurrent: 2000,
    cents: 200000,
  },
  {
    name: "overdrawn checking",
    accountKind: "checking",
    plaidCurrent: -35.5,
    cents: -3550,
  },
  {
    name: "card owing",
    accountKind: "credit",
    plaidCurrent: 2000,
    cents: -200000,
  },
  {
    name: "card overpaid",
    accountKind: "credit",
    plaidCurrent: -12.34,
    cents: 1234,
  },
  {
    name: "loan",
    accountKind: "loan",
    plaidCurrent: 15000.005,
    cents: -1500001,
  },
  { name: "paid-off card", accountKind: "credit", plaidCurrent: 0, cents: 0 },
  {
    name: "investment unchanged",
    accountKind: "investment",
    plaidCurrent: 10000,
    cents: 1000000,
  },
  {
    name: "unknown stays unknown",
    accountKind: "credit",
    plaidCurrent: null,
    cents: null,
  },
];
