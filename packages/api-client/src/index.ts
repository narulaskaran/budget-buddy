import createFetchClient from "openapi-fetch";
import { queryOptions } from "@tanstack/react-query";
import type { paths, Error as ApiErrorBody } from "./schema.ts";

export type { paths } from "./schema.ts";
export type { Account, CategoryGroup, Page, Status } from "./schema.ts";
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
  return createFetchClient<paths>({
    baseUrl: options.baseUrl ?? "",
    fetch: options.fetch,
  });
}

export function apiQueries(client = createClient()) {
  return {
    status: () =>
      queryOptions({
        queryKey: ["get", "/api/v1/status"],
        queryFn: async () => {
          const { data, error, response } = await client.GET("/api/v1/status");
          if (!response.ok)
            throw new ApiError(
              response.status,
              (error ?? {
                error: {
                  code: "request_failed",
                  message: "That request could not be completed.",
                },
              }) as ApiErrorBody,
            );
          return data;
        },
      }),
    accounts: (query?: { cursor?: string; limit?: number }) =>
      queryOptions({
        queryKey: ["get", "/api/v1/accounts", query ?? {}],
        queryFn: async () => {
          const { data, error, response } = await client.GET(
            "/api/v1/accounts",
            { params: { query } },
          );
          if (!response.ok)
            throw new ApiError(response.status, error as ApiErrorBody);
          return data;
        },
      }),
    categoryGroups: (query?: { cursor?: string; limit?: number }) =>
      queryOptions({
        queryKey: ["get", "/api/v1/category-groups", query ?? {}],
        queryFn: async () => {
          const { data, error, response } = await client.GET(
            "/api/v1/category-groups",
            { params: { query } },
          );
          if (!response.ok)
            throw new ApiError(response.status, error as ApiErrorBody);
          return data;
        },
      }),
  };
}
