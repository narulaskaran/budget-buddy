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

/** What each waiting row may be: this household's habits, and any suggestion. */
export function useReview(enabled: boolean) {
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
      return new Map(items.map((row) => [row.id, row]));
    },
  });
}

export const waiting = (row: Item) => row.needsReview && !row.reviewed;

/**
 * Whether it still asks "own account, or spending?". Marking it reviewed takes
 * it out of To Review but is no answer; leaving it out of the totals is.
 */
export const unanswered = (
  row: Pick<Item, "typeReason" | "excluded" | "needsReview" | "reviewed">,
) =>
  row.typeReason === "unpaired-transfer" &&
  (!row.excluded || (row.needsReview && !row.reviewed));

export type Detail = Body<"/api/v1/transactions/{id}">;

/**
 * Changes rows wherever they are cached, lists and open details alike, and the
 * count left to review with them. Returns how to put everything back.
 */
export function patchRows(
  client: QueryClient,
  ids: ReadonlySet<string>,
  change: (row: Item) => Patch,
): () => void {
  const answered = new Set<string>();
  /** A patcher that remembers what it covered up, one memory per kind of copy. */
  function patcher<Row extends Pick<Item, "id" | "needsReview" | "reviewed">>(
    next: (row: Row) => object,
  ) {
    const before = new Map<string, object>();
    return {
      apply: (row: Row): Row => {
        if (!ids.has(row.id)) return row;
        const patch = next(row);
        const changed = { ...row, ...patch };
        if (!before.has(row.id)) {
          before.set(
            row.id,
            Object.fromEntries(
              Object.keys(patch).map((key) => [key, row[key as keyof Row]]),
            ),
          );
          if (waiting(row as never) && !waiting(changed as never))
            answered.add(row.id);
        }
        return changed;
      },
      revert: (row: Row): Row => ({ ...row, ...before.get(row.id) }),
    };
  }
  const listed = patcher<Item>(change);
  const detailed = patcher<Detail>((row) => {
    const patch: Record<string, unknown> = change(row as unknown as Item);
    // What the detail knows that a list row doesn't.
    return {
      ...patch,
      ...("categoryId" in patch &&
        !("categorySource" in patch) && { categorySource: "user" }),
      ...("merchant" in patch &&
        !("merchantSource" in patch) && { merchantSource: "user" }),
      ...(patch.typeReason === "user" && { userType: patch.type }),
    };
  });
  const each = (row: (row: Item) => Item, one: (row: Detail) => Detail) => {
    client.setQueriesData<InfiniteData<Page>>(
      { queryKey: keys.lists },
      (data) =>
        // Other screens keep short, unpaged lists under the same key.
        data?.pages && {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map(row),
          })),
        },
    );
    client.setQueriesData<Detail>(
      { queryKey: keys.details },
      (data) => data && one(data),
    );
  };
  const count = (by: number) =>
    client.setQueriesData<Totals>(
      {
        queryKey: keys.totals,
        predicate: (q) =>
          (q.queryKey[2] as Address | undefined)?.needsReview === "1",
      },
      (totals) => totals && { ...totals, count: totals.count + by },
    );
  each(listed.apply, detailed.apply);
  if (answered.size) count(-answered.size);
  return () => {
    each(listed.revert, detailed.revert);
    if (answered.size) count(answered.size);
  };
}
