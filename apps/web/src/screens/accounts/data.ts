// What the Accounts screen asks the server beyond the shared reads, and how an
// edit shows before the server answers.
import type { paths } from "@budget-buddy/api-client";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { parseDate } from "@/lib/date";

type Json<Path extends keyof paths> = paths[Path] extends {
  get: { responses: { 200: { content: { "application/json": infer Body } } } };
}
  ? Body
  : never;
export type ApiAccount = Json<"/api/v1/accounts/{id}">;
export type Groups = Json<"/api/v1/account-groups">;
export type Trades = Json<"/api/v1/investment-transactions">;

export const RANGES = { "3 mo": 3, "6 mo": 6, "1 yr": 12 } as const;
export type Range = keyof typeof RANGES;

/**
 * The last day of the month the range counts from, so that each point after it
 * closes a month.
 */
export function rangeStart(today: string, range: Range): string {
  const date = parseDate(today);
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - RANGES[range] + 1, 0),
  )
    .toISOString()
    .slice(0, 10);
}

/**
 * Totals and histories are worked out by the server, so they are read again
 * after any write, including an Undo.
 */
export function useFreshFigures() {
  const cache = useQueryClient();
  useEffect(() => {
    const middleware = {
      onResponse({
        request,
        response,
      }: {
        request: Request;
        response: Response;
      }) {
        if (request.method !== "GET" && response.ok)
          void cache.invalidateQueries();
      },
    };
    api.use(middleware);
    return () => api.eject(middleware);
  }, [cache]);
}

type Edit = (account: ApiAccount) => ApiAccount;

/** Shows an edit at once wherever the account is held. Returns the way back. */
function show(cache: QueryClient, id: string, edit: Edit) {
  void cache.cancelQueries({ queryKey: ["accounts"] });
  const before = cache.getQueriesData({ queryKey: ["accounts"] });
  cache.setQueriesData<Groups | ApiAccount | { id: string; name: string }[]>(
    { queryKey: ["accounts"] },
    (held) => {
      if (!held) return held;
      // The shared list of names, for other screens.
      if (Array.isArray(held)) return held;
      if (!("groups" in held)) return held.id === id ? edit(held) : held;
      return {
        ...held,
        groups: held.groups.map((group) => ({
          ...group,
          items: group.items.map((item) =>
            item.id === id ? edit(item) : item,
          ),
        })),
      };
    },
  );
  return () => {
    for (const [key, data] of before) cache.setQueryData(key, data);
  };
}

export interface AccountWrite {
  title: string;
  /** The edit to show before the server answers. */
  account?: { id: string; edit: Edit };
  send: () => Promise<{ batch: string }>;
}

export function useAccountChange() {
  const cache = useQueryClient();
  const { run } = useChanges();
  return ({ title, account, send }: AccountWrite) =>
    run({
      title,
      apply: () => (account ? show(cache, account.id, account.edit) : () => {}),
      send,
    });
}
