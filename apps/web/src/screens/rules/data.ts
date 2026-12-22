// The saved rules, and what one would change.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ApiError } from "@budget-buddy/api-client";
import { api, everyPage, keys, unwrap } from "@/lib/api";

export const listKey = [...keys.rules, "list"];

export function useRules() {
  return useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) =>
      everyPage((cursor) =>
        unwrap(
          api.GET("/api/v1/rules", {
            signal,
            params: { query: { cursor, limit: 100 } },
          }),
        ),
      ),
  });
}
/** What applying would do: of a draft, or with none of the rules as saved. */
export function usePreview(rule: object | null | undefined) {
  return useQuery({
    queryKey: [...keys.rules, "preview", rule ?? "saved"],
    enabled: rule !== null,
    placeholderData: keepPreviousData,
    retry: (count, error) =>
      count < 2 && !(error instanceof ApiError && error.status < 500),
    queryFn: ({ signal }) =>
      unwrap(
        api.POST("/api/v1/rules/preview", { signal, body: { rule } as object }),
      ),
  });
}
