// Reading the ledger, and the edits the screen can make to it.
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import type { paths } from "@budget-buddy/api-client";
import { api, everyPage, keys, unwrap } from "@/lib/api";
import type { Address } from "@/lib/address";

type Body<Path extends keyof paths> = paths[Path] extends {
  get: { responses: { 200: { content: { "application/json": infer B } } } };
}
  ? B
  : never;

export type Page = Body<"/api/v1/transactions">;
export type Item = Page["items"][number];
export type Totals = Body<"/api/v1/transactions/totals">;
export type Patch = Partial<Item>;

const MINUTE = 60_000;

export function useLedger(query: Address) {
  return useInfiniteQuery({
    queryKey: keys.list(query),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: Page) => page.nextCursor ?? undefined,
    queryFn: ({ pageParam, signal }) =>
      unwrap(
        api.GET("/api/v1/transactions", {
          signal,
          params: { query: { ...query, limit: 100, cursor: pageParam } },
        }),
      ),
    // The old matches stay up until the new ones are in.
    placeholderData: keepPreviousData,
    // Pages are kept, so coming back finds the same rows where they were.
    staleTime: 5 * MINUTE,
    gcTime: 30 * MINUTE,
    refetchOnWindowFocus: false,
  });
}

export function useTotals(query: Address) {
  return useQuery({
    queryKey: keys.total(query),
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/v1/transactions/totals", { signal, params: { query } }),
      ),
  });
}

/** What this household usually files each waiting merchant under. */
export function useLikely(enabled: boolean) {
  return useQuery({
    queryKey: keys.review,
    enabled,
    queryFn: async ({ signal }) => {
      const items = await everyPage((cursor) =>
        unwrap(
          api.GET("/api/v1/review", {
            signal,
            params: { query: { cursor, limit: 100 } },
          }),
        ),
      );
      return new Map(
        items.map((row) => [row.id, row.likelyCategories.map((c) => c.id)]),
      );
    },
  });
}

export const waiting = (row: Item) => row.needsReview && !row.reviewed;

/**
 * Changes rows wherever they are cached, and the count left to review with
 * them. Returns how to put both back.
 */
export function patchRows(
  client: QueryClient,
  ids: ReadonlySet<string>,
  change: (row: Item) => Patch,
): () => void {
  const before = new Map<string, Patch>();
  let answered = 0;
  const each = (next: (row: Item) => Item) =>
    client.setQueriesData<InfiniteData<Page>>(
      { queryKey: keys.lists },
      (data) =>
        // Other screens keep short, unpaged lists under the same key.
        data?.pages && {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((row) => (ids.has(row.id) ? next(row) : row)),
          })),
        },
    );
  const count = (by: number) =>
    client.setQueriesData<Totals>(
      {
        queryKey: keys.totals,
        predicate: (q) =>
          (q.queryKey[2] as Address | undefined)?.needsReview === "1",
      },
      (totals) => totals && { ...totals, count: totals.count + by },
    );
  each((row) => {
    const patch = change(row);
    const next = { ...row, ...patch };
    if (!before.has(row.id)) {
      before.set(
        row.id,
        Object.fromEntries(
          Object.keys(patch).map((key) => [key, row[key as keyof Item]]),
        ),
      );
      if (waiting(row) && !waiting(next)) answered++;
    }
    return next;
  });
  if (answered) count(-answered);
  return () => {
    each((row) => ({ ...row, ...before.get(row.id) }));
    if (answered) count(answered);
  };
}
