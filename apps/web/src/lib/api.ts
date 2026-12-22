// The server, through the typed client, and the query keys every screen shares.
import { ApiError, createClient, readApiError } from "@budget-buddy/api-client";

export const api = createClient();

/** The body of a call that worked; anything else is thrown with its message. */
export async function unwrap<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await call;
  if (!response.ok)
    throw new ApiError(response.status, await readApiError(response, error));
  return data as T;
}

/** Every row of a short, cursor-paged list, such as categories or accounts. */
export async function everyPage<T>(
  page: (cursor?: string) => Promise<{
    items: T[];
    nextCursor: string | null;
  }>,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const next = await page(cursor);
    items.push(...next.items);
    cursor = next.nextCursor ?? undefined;
  } while (cursor);
  return items;
}

/**
 * Every key starts with what it reads, so one invalidation reaches every
 * screen that shows it: `["transactions"]` covers lists and totals.
 */
export const keys = {
  status: ["status"],
  categories: ["categories"],
  accounts: ["accounts"],
  tags: ["tags"],
  transactions: ["transactions"],
  details: ["transactions", "one"],
  detail: (id: string) => ["transactions", "one", id],
  lists: ["transactions", "list"],
  list: (query: object) => ["transactions", "list", query],
  totals: ["transactions", "totals"],
  total: (query: object) => ["transactions", "totals", query],
  review: ["review"],
  months: ["months"],
  rules: ["rules"],
  views: ["views"],
  dashboards: ["dashboards"],
  agents: ["agents"],
  activity: ["activity"],
} as const;
