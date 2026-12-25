import createFetchClient from "openapi-fetch";
import { queryOptions } from "@tanstack/react-query";
import type { paths, Error as ApiErrorBody } from "./schema.ts";

export type { paths } from "./schema.ts";
export type {
  Account,
  Activity,
  Agent,
  AnalyticsCashFlow,
  AnalyticsCashFlowRequest,
  AnalyticsQuery,
  AnalyticsQueryResult,
  BackupCopy,
  Backups,
  CategoryGroup,
  Connections,
  Dashboard,
  LinePayment,
  LinkResult,
  Mail,
  Webhook,
  Learning,
  Page,
  Rule,
  RuleActions,
  RuleCondition,
  RuleConditions,
  RulePreview,
  RuleSample,
  SavedQuery,
  SavedView,
  StartDate,
  Status,
} from "./schema.ts";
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

export async function readApiError(response: Response, error: unknown) {
  if (error && typeof error === "object" && "error" in error)
    return error as ApiErrorBody;
  try {
    const body = await response.clone().json();
    if (body && typeof body === "object" && "error" in body)
      return body as ApiErrorBody;
  } catch {
    // Proxies and other layers may return HTML or plain text.
  }
  return {
    error: {
      code: "request_failed",
      message: "That request could not be completed.",
    },
  };
}

export function apiQueries(client = createClient()) {
  return {
    get: <Path extends keyof paths>(path: Path) =>
      queryOptions({
        queryKey: ["get", path],
        queryFn: async () => {
          const { data, error, response } = await client.GET(path as never);
          if (!response.ok)
            throw new ApiError(
              response.status,
              await readApiError(response, error),
            );
          return data;
        },
      }),
  };
}
