// Saved views and their answers on the server.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ApiError } from "@budget-buddy/api-client";
import { api, everyPage, keys, unwrap } from "@/lib/api";
import type { Result, SavedQuery } from "./words.ts";

export function useViews() {
  return useQuery({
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
}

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
