// What the Accounts screen asks the server beyond the shared reads, and how an
// edit shows before the server answers.
import type { paths } from "@budget-buddy/api-client";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { keys } from "@/lib/api";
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

/** The fields an edit sets, worked out from what is held. */
type Edit = (account: ApiAccount) => Partial<ApiAccount>;

/**
 * Shows an edit at once wherever the account is held. The way back restores
 * only what this edit set, so it can't take another change with it.
 */
function show(cache: QueryClient, id: string, edit: Edit) {
  let before: Partial<ApiAccount> | undefined;
  const set = (patch: Edit) => {
    const one = (account: ApiAccount) =>
      account.id === id ? { ...account, ...patch(account) } : account;
    cache.setQueriesData<Groups | ApiAccount | unknown[]>(
      { queryKey: keys.accounts },
      (held) => {
        // Not the shared list of names, which other screens read.
        if (!held || Array.isArray(held)) return held;
        if (!("groups" in held)) return one(held);
        return {
          ...held,
          groups: held.groups.map((group) => ({
            ...group,
            items: group.items.map(one),
          })),
        };
      },
    );
  };
  set((account) => {
    const patch = edit(account);
    before ??= Object.fromEntries(
      Object.keys(patch).map((key) => [key, account[key as keyof ApiAccount]]),
    );
    return patch;
  });
  return () => set(() => before ?? {});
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
