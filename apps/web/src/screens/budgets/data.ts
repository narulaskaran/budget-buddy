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
export type Group = Ok<"/api/v1/category-groups", "get">["items"][number];

/**
 * All under `months`, so the shared change and Undo refresh them with every
 * other month figure.
 */
export const monthKeys = {
  all: keys.months,
  groups: [...keys.months, "category-groups"],
  budgets: (month: string) => [...keys.months, "budgets", month],
  summary: (month: string) => [...keys.months, "summary", month],
  suggestions: (month: string) => [...keys.months, "suggestions", month],
  usage: (id: string, intoId: string) => [...keys.months, "usage", id, intoId],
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
  const enabled = month !== undefined;
  const common = { enabled, retry: 1, placeholderData: keepPreviousData };
  const query = () => ({ params: { query: { month: month! } } });
  const budgets = useQuery({
    ...common,
    queryKey: monthKeys.budgets(month ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/budgets", query())),
  });
  const summary = useQuery({
    ...common,
    queryKey: monthKeys.summary(month ?? ""),
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/months/{month}", {
          params: { path: { month: month! } },
        }),
      ),
  });
  const groups = useQuery({
    queryKey: monthKeys.groups,
    queryFn: allGroups,
    retry: 1,
  });
  const suggestions = useQuery({
    ...common,
    queryKey: monthKeys.suggestions(month ?? ""),
    queryFn: () => unwrap(api.GET("/api/v1/budgets/suggestions", query())),
  });
  const all = [status, budgets, summary, groups, suggestions];
  return {
    month,
    today,
    budgets: budgets.data,
    summary: summary.data,
    groups: groups.data,
    suggestions: suggestions.data,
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
    // Other screens' names for categories: read again when they next look.
    const forget = () =>
      client.removeQueries({ queryKey: keys.categories, type: "inactive" });
    const reread = () => client.invalidateQueries({ queryKey: monthKeys.all });
    return ({ title, run, now }: Write) => {
      void changes.run({
        title,
        apply: () => {
          void client.cancelQueries({ queryKey: monthKeys.all });
          const before = client.getQueriesData({ queryKey: monthKeys.all });
          now?.(client);
          forget();
          return () => {
            for (const [key, data] of before) client.setQueryData(key, data);
            forget();
          };
        },
        send: () => {
          const sent = queue.then(run);
          queue = sent.catch(() => reread());
          return sent.then((done) => ({
            batch: (done as { batch?: string | null }).batch ?? null,
          }));
        },
      });
    };
  }, [client, changes]);
}
