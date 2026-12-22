// What the screen reads and writes. Every figure comes from the API.
import type { paths } from "@budget-buddy/api-client";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { api, everyPage, keys, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { monthOf } from "@/lib/months";
import { useStatus } from "@/lib/queries";

type Ok<P extends keyof paths, M extends keyof paths[P]> = paths[P][M] extends {
  responses: { 200: { content: { "application/json": infer T } } };
}
  ? T
  : never;
export type Budgets = Ok<"/api/v1/budgets", "get">;
export type Month = Ok<"/api/v1/months/{month}", "get">;
export type Suggestions = Ok<"/api/v1/budgets/suggestions", "get">;
export type Page = {
  budgets: Budgets;
  summary: Month;
  suggestions: Suggestions;
};
export type Group = Ok<"/api/v1/category-groups", "get">["items"][number];

/**
 * All under `months`, so the shared change and Undo refresh them with every
 * other month figure.
 */
export const monthKeys = {
  all: keys.months,
  groups: [...keys.months, "category-groups"],
  page: (month: string) => [...keys.months, "page", month],
  usage: (id: string, intoId: string, month: string) => [
    ...keys.months,
    "usage",
    id,
    intoId,
    month,
  ],
};

const allGroups = () =>
  everyPage<Group>((cursor) =>
    unwrap(
      api.GET("/api/v1/category-groups", {
        params: { query: { cursor, limit: 100 } },
      }),
    ),
  );

/** `asked` is the month in the address; without one, today's. */
export function useBudgetData(asked: string | undefined) {
  const status = useStatus();
  const today = status.data?.today;
  const month = asked ?? (today && monthOf(today));
  // One read of everything the month shows, so the screen never puts one
  // month's budgets beside another's sum: the old month stays until all of the
  // new one has answered.
  const page = useQuery({
    queryKey: monthKeys.page(month ?? ""),
    enabled: month !== undefined,
    retry: 1,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const query = { params: { query: { month: month! } } };
      const [budgets, summary, suggestions] = await Promise.all([
        unwrap(api.GET("/api/v1/budgets", query)),
        unwrap(
          api.GET("/api/v1/months/{month}", {
            params: { path: { month: month! } },
          }),
        ),
        unwrap(api.GET("/api/v1/budgets/suggestions", query)),
      ]);
      return { budgets, summary, suggestions };
    },
  });
  const groups = useQuery({
    queryKey: monthKeys.groups,
    queryFn: allGroups,
    retry: 1,
  });
  const all = [status, page, groups];
  return {
    month,
    today,
    ...page.data,
    groups: groups.data,
    failed: all.some((q) => q.isError && q.data === undefined),
    retry: () => {
      for (const q of all) if (q.isError) void q.refetch();
    },
  };
}

export type Write = {
  /** Said when it is done, beside Undo. */
  title: string;
  /** The write's answer carries the `batch` that Undo takes back. */
  run: () => Promise<unknown>;
  /** Changes the cache at once; a refusal or Undo puts it back. */
  now?: (client: QueryClient) => void;
};

/** Writes are sent one at a time, so quick repeats arrive in the order made. */
let queue: Promise<unknown> = Promise.resolve();

/** The shared change, with this screen's caches. */
export function useWrite() {
  const client = useQueryClient();
  const changes = useChanges();
  return useMemo(() => {
    return ({ title, run, now }: Write) => {
      void changes.run({
        title,
        apply: () => {
          void client.cancelQueries({ queryKey: monthKeys.all });
          const before = client.getQueriesData({ queryKey: monthKeys.all });
          now?.(client);
          return () => {
            for (const [key, data] of before) client.setQueryData(key, data);
          };
        },
        send: () => {
          const sent = queue.then(run);
          queue = sent.catch(() => {});
          return sent.then((done) => ({
            batch: (done as { batch?: string | null }).batch ?? null,
          }));
        },
      });
    };
  }, [client, changes]);
}
