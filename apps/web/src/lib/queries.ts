// What nearly every screen needs: today, and the names behind the ids.
import { useQuery } from "@tanstack/react-query";
import type { Category, ChartColor } from "@/types";
import { api, everyPage, keys, unwrap } from "./api.ts";

const HOUR = 60 * 60_000;

/** The server's day, which is what every month and "Today" is counted from. */
export function useStatus() {
  return useQuery({
    queryKey: keys.status,
    queryFn: ({ signal }) => unwrap(api.GET("/api/v1/status", { signal })),
  });
}

export interface CatalogCategory extends Category {
  groupId: string;
  groupName: string;
  /** Left out of the totals, by itself or by its group. */
  excluded: boolean;
}

export function useCategories() {
  return useQuery({
    queryKey: keys.categories,
    staleTime: HOUR,
    queryFn: async ({ signal }) => {
      const groups = await everyPage((cursor) =>
        unwrap(
          api.GET("/api/v1/category-groups", {
            signal,
            params: { query: { cursor, limit: 100 } },
          }),
        ),
      );
      const categories: CatalogCategory[] = [];
      for (const [index, group] of groups.entries()) {
        // A group's place picks the colour, so its categories share one.
        const color: ChartColor = index < 8 ? ((index + 1) as 1) : "other";
        for (const c of group.categories)
          categories.push({
            id: c.id,
            name: c.name,
            emoji: c.emoji ?? group.emoji ?? "🏷️",
            color,
            groupId: group.id,
            groupName: group.name,
            excluded: c.excluded || group.excluded,
          });
      }
      return {
        categories,
        groups: groups.map((g) => ({ id: g.id, name: g.name })),
        byId: new Map(categories.map((c) => [c.id, c])),
      };
    },
  });
}

export function useAccounts() {
  return useQuery({
    queryKey: keys.accounts,
    staleTime: HOUR,
    queryFn: async ({ signal }) => {
      const accounts = await everyPage((cursor) =>
        unwrap(
          api.GET("/api/v1/accounts", {
            signal,
            params: {
              query: {
                cursor,
                limit: 100,
                includeClosed: "true",
                includeHidden: "true",
              },
            },
          }),
        ),
      );
      return accounts.map((a) => ({
        id: a.id,
        name: a.displayName ?? a.userName ?? a.name ?? "Account",
      }));
    },
  });
}

export function useTags() {
  return useQuery({
    queryKey: keys.tags,
    staleTime: HOUR,
    queryFn: ({ signal }) =>
      everyPage((cursor) =>
        unwrap(
          api.GET("/api/v1/tags", {
            signal,
            params: { query: { cursor, limit: 100 } },
          }),
        ),
      ),
  });
}
