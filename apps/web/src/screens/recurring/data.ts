// What the screen reads and writes. Every figure comes from the API.
import type { paths } from "@budget-buddy/api-client";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { api, everyPage, keys, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { monthOf } from "@/lib/months";
import { useCategories, useStatus } from "@/lib/queries";

type Ok<P extends keyof paths, M extends keyof paths[P]> = paths[P][M] extends {
  responses: { 200: { content: { "application/json": infer T } } };
}
  ? T
  : never;
export type Bill = Ok<"/api/v1/recurrings", "get">["items"][number];
export type Summary = Ok<"/api/v1/recurrings/summary", "get">;
export type Due = Summary["upcoming"][number];
export type Suggested = Ok<
  "/api/v1/recurrings/suggestions",
  "get"
>["items"][number];
export type Detail = Ok<"/api/v1/recurrings/{id}", "get">;
export type ScheduledCharge = Summary["scheduled"][number];
export type Interval = NonNullable<Bill["interval"]>;

export const intervals: Record<Interval, string> = {
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  semimonthly: "Twice a month",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
};
export const intervalOptions = Object.entries(intervals).map(
  ([value, label]) => ({ value: value as Interval, label }),
);

/** Under `months`, so a change or Undo anywhere reads these again. */
const root = [...keys.months, "recurring"];
export const billKeys = {
  all: root,
  list: [...root, "list"],
  summary: [...root, "summary"],
  suggestions: [...root, "suggestions"],
  one: (id: string) => [...root, "one", id],
};

export function useRecurringData() {
  const status = useStatus();
  const categories = useCategories();
  const list = useQuery({
    queryKey: billKeys.list,
    retry: 1,
    queryFn: () =>
      everyPage<Bill>((cursor) =>
        unwrap(
          api.GET("/api/v1/recurrings", {
            params: { query: { cursor, limit: 100 } },
          }),
        ),
      ),
  });
  const month = status.data && monthOf(status.data.today);
  const summary = useQuery({
    queryKey: billKeys.summary,
    enabled: !!month,
    retry: 1,
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/recurrings/summary", {
          params: { query: { month: month! } },
        }),
      ),
  });
  const suggestions = useQuery({
    queryKey: billKeys.suggestions,
    retry: 1,
    queryFn: async () =>
      (await unwrap(api.GET("/api/v1/recurrings/suggestions"))).items,
  });
  const all = [status, categories, list, summary, suggestions];
  return {
    today: status.data?.today,
    categories: categories.data,
    list: list.data,
    summary: summary.data,
    suggestions: suggestions.data,
    failed: all.some((q) => q.isError && q.data === undefined),
    ready: all.every((q) => q.data !== undefined),
    retry: () => {
      for (const q of all) if (q.isError) void q.refetch();
    },
  };
}

export type Write<T> = {
  /** Said when it is done, beside Undo. */
  title: string;
  /** The answer carries the `batch` that Undo takes back. */
  run: () => Promise<T>;
  /** Changes the cache at once; a refusal or Undo puts it back. */
  now?: (client: QueryClient) => void;
  done?: (result: T) => void;
};

/** Sent one at a time, so quick answers arrive in the order made. */
let queue: Promise<unknown> = Promise.resolve();

export function useWrite() {
  const client = useQueryClient();
  const changes = useChanges();
  return useMemo(() => {
    const reread = () => client.invalidateQueries({ queryKey: billKeys.all });
    return <T extends { batch: string | null }>({
      title,
      run,
      now,
      done,
    }: Write<T>) =>
      void changes.run({
        title,
        apply: () => {
          void client.cancelQueries({ queryKey: billKeys.all });
          const before = client.getQueriesData({ queryKey: billKeys.all });
          now?.(client);
          return () => {
            for (const [key, data] of before) client.setQueryData(key, data);
          };
        },
        send: () => {
          const sent = queue.then(run);
          queue = sent.catch(() => reread());
          return sent.then((result) => {
            done?.(result);
            return { batch: result.batch };
          });
        },
      });
  }, [client, changes]);
}

/** Takes a bill off every list at once, with its share of the totals. */
export function drop(client: QueryClient, id: string) {
  client.setQueryData<Bill[]>(billKeys.list, (old) =>
    old?.filter((b) => b.id !== id),
  );
  client.setQueryData<Suggested[]>(billKeys.suggestions, (old) =>
    old?.filter((b) => b.id !== id),
  );
  client.setQueryData<Summary>(billKeys.summary, (old) => {
    if (!old) return old;
    const mine = (d: Due) => d.recurringId === id;
    const open = [...old.upcoming, ...old.overdue].filter(mine);
    const bill = old.yearly.items.find((i) => i.id === id);
    return {
      ...old,
      upcoming: old.upcoming.filter((d) => !mine(d)),
      overdue: old.overdue.filter((d) => !mine(d)),
      stillToComeCents:
        old.stillToComeCents -
        (bill ? open.reduce((sum, d) => sum + d.amountCents, 0) : 0),
      yearly: {
        ...old.yearly,
        items: old.yearly.items.filter((i) => i.id !== id),
        totalCents: old.yearly.totalCents - (bill?.yearlyCostCents ?? 0),
      },
    };
  });
}

export const confirmBill = (id: string) =>
  unwrap(
    api.POST("/api/v1/recurrings/{id}/confirm", { params: { path: { id } } }),
  );
export const dismissBill = (id: string) =>
  unwrap(
    api.POST("/api/v1/recurrings/{id}/dismiss", { params: { path: { id } } }),
  );
export const stopBill = (id: string) =>
  unwrap(
    api.POST("/api/v1/recurrings/{id}/stop", { params: { path: { id } } }),
  );

/** Confirm or dismiss a suggestion in one step. */
export function useDecide() {
  const write = useWrite();
  return (id: string, name: string, accept: boolean) =>
    write({
      title: accept ? `${name} confirmed` : `${name} dismissed`,
      now: (client) => {
        if (!accept) return drop(client, id);
        const found = client
          .getQueryData<Suggested[]>(billKeys.suggestions)
          ?.find((s) => s.id === id);
        client.setQueryData<Suggested[]>(billKeys.suggestions, (old) =>
          old?.filter((s) => s.id !== id),
        );
        if (found)
          client.setQueryData<Bill[]>(billKeys.list, (old) =>
            old?.map((b) =>
              b.id === id ? { ...b, decision: "confirmed" } : b,
            ),
          );
      },
      run: (): Promise<{ batch: string | null }> =>
        accept ? confirmBill(id) : dismissBill(id),
    });
}

export const scheduleCharge = (body: {
  merchant: string;
  amountCents: number;
  dueDate: string;
  categoryId?: string | null;
  note?: string | null;
}) => unwrap(api.POST("/api/v1/scheduled-charges", { body }));
export const takeBackCharge = (id: string) =>
  unwrap(
    api.POST("/api/v1/scheduled-charges/{id}/cancel", {
      params: { path: { id } },
    }),
  );
export const matchCharge = (id: string, transactionId: string) =>
  unwrap(
    api.POST("/api/v1/scheduled-charges/{id}/reconcile", {
      params: { path: { id } },
      body: { transactionId },
    }),
  );

/** Taking a charge back, or matching it, in one step with Undo. */
export function useScheduledActions() {
  const write = useWrite();
  return {
    takeBack: (c: { id: string; merchant: string }) =>
      write({
        title: `${c.merchant} taken back`,
        run: () => takeBackCharge(c.id),
      }),
    match: (c: { id: string; merchant: string }, transactionId: string) =>
      write({
        title: `${c.merchant} matched`,
        run: () => matchCharge(c.id, transactionId),
      }),
  };
}
