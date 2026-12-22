// Accounts, categories and empty collections shared by the scenarios.
import type { Account, Category, CategoryGroup, Facts } from "../types.ts";

export const checking: Account = {
  id: "checking",
  kind: "checking",
  currency: "USD",
  balanceCents: 200000,
};
export const card: Account = {
  id: "card",
  kind: "credit",
  currency: "USD",
  balanceCents: -200000,
};
export const savings: Account = {
  id: "savings",
  kind: "savings",
  currency: "USD",
  balanceCents: 500000,
};

export const groups: CategoryGroup[] = [{ id: "living" }, { id: "home" }];
export const categories: Category[] = [
  { id: "groceries", groupId: "living" },
  { id: "dining", groupId: "living" },
  { id: "rent", groupId: "home" },
  { id: "utilities", groupId: "home" },
];

export const empty: Facts = {
  accounts: [checking, card, savings],
  groups,
  categories,
  transactions: [],
  splits: [],
  baselines: [],
  overrides: [],
  rollovers: [],
  occurrences: [],
};
