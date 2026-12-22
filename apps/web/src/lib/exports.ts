import type { Address } from "./address.ts";

// What Transactions last showed, so that Settings can offer the same rows.
let last: Address = {};
export const rememberFilters = (query: Address) => {
  last = query;
};
export const lastFilters = () => last;

/** Where the server writes the matching rows as CSV. */
export const csvAddress = (query: Address) =>
  `/api/v1/exports/transactions.csv${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ""}`;
export const EVERYTHING = "/api/v1/exports/everything.json";
