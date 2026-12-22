// Saved views and their answers on the server.
import {
  keepPreviousData,
  queryOptions,
  useQuery,
} from "@tanstack/react-query";
import { ApiError } from "@budget-buddy/api-client";
import { useRef } from "react";
import { api, everyPage, keys, unwrap } from "@/lib/api";
import type { Result, SavedQuery, Show } from "./words.ts";

export const viewsQuery = queryOptions({
  queryKey: keys.views,
  queryFn: ({ signal }) =>
    everyPage((cursor) =>
      unwrap(
        api.GET("/api/v1/views", {
          signal,
          params: { query: { cursor, limit: 100 } },
        }),
      ),
    ),
});
export const useViews = () => useQuery(viewsQuery);

/** The answer to a view's question. The last one stays up while it changes. */
export function useAnswer(query: SavedQuery | undefined) {
  return useQuery({
    // Under `months`, so a change or Undo anywhere reads it again.
    queryKey: [...keys.months, "analytics", { kind: "query", ...query }],
    enabled: !!query,
    placeholderData: keepPreviousData,
    retry: (count, error) =>
      count < 2 && !(error instanceof ApiError && error.status < 500),
    queryFn: ({ signal }) =>
      unwrap(
        api.POST("/api/v1/analytics", {
          signal,
          body: { kind: "query", ...query! },
        }),
      ) as Promise<Result>,
  });
}

/** Why the engine refused a question, in its own words. */
export function refusal(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.status >= 500) return undefined;
  return (
    Object.values(error.body.error.fields ?? {})[0] ?? error.body.error.message
  );
}

/** Why there is no answer, for whoever asked. */
export const problemOf = (error: unknown) =>
  error
    ? (refusal(error) ??
      "Your data is fine. Check your connection and try again.")
    : undefined;

/** An answer with the question it answers. */
export interface Shown {
  show: Show;
  query: SavedQuery;
  result: Result;
}

/**
 * The answer to a question. While the next one is worked out the last stays, to
 * be drawn the way it was asked, never the new way.
 */
export function useShown(show: Show, query: SavedQuery) {
  const answer = useAnswer(query);
  const last = useRef<Shown>(undefined);
  if (answer.data && !answer.isPlaceholderData)
    last.current = { show, query, result: answer.data };
  return { answer, shown: last.current };
}
