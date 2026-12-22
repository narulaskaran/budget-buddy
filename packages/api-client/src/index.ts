import { queryOptions } from "@tanstack/react-query";
import type {
  Account,
  CategoryGroup,
  Error as ApiErrorBody,
  Page,
  Status,
} from "./schema.ts";

export type { Account, CategoryGroup, Page, Status };
export type { Error as ApiErrorBody } from "./schema.ts";

export class ApiError extends Error {
  status: number;
  body: ApiErrorBody;
  constructor(status: number, body: ApiErrorBody) {
    super(body.error.message);
    this.status = status;
    this.body = body;
  }
}

export function createClient(
  options: { baseUrl?: string; fetch?: typeof fetch } = {},
) {
  const baseUrl = options.baseUrl ?? "";
  const fetchFn = options.fetch ?? fetch;
  async function get<T>(
    path: string,
    query?: Record<string, string | number | undefined>,
  ) {
    const url = new URL(path, baseUrl || "http://local.invalid");
    for (const [key, value] of Object.entries(query ?? {}))
      if (value !== undefined) url.searchParams.set(key, String(value));
    const response = await fetchFn(baseUrl ? url : url.pathname + url.search, {
      headers: { accept: "application/json" },
    });
    const body = await response.json();
    if (!response.ok) throw new ApiError(response.status, body as ApiErrorBody);
    return body as T;
  }
  return {
    status: () => get<Status>("/api/v1/status"),
    accounts: (query?: { cursor?: string; limit?: number }) =>
      get<Page<Account>>("/api/v1/accounts", query),
    categoryGroups: (query?: { cursor?: string; limit?: number }) =>
      get<Page<CategoryGroup>>("/api/v1/category-groups", query),
  };
}

export function apiQueries(client = createClient()) {
  return {
    status: () =>
      queryOptions({ queryKey: ["status"], queryFn: () => client.status() }),
    accounts: (query?: { cursor?: string; limit?: number }) =>
      queryOptions({
        queryKey: ["accounts", query ?? {}],
        queryFn: () => client.accounts(query),
      }),
    categoryGroups: (query?: { cursor?: string; limit?: number }) =>
      queryOptions({
        queryKey: ["category-groups", query ?? {}],
        queryFn: () => client.categoryGroups(query),
      }),
  };
}
