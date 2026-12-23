import { useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { keys } from "@/lib/api";

/**
 * How many transactions wait for a look, as whichever screen last asked the
 * server heard it. The column asks nothing itself, and says nothing until then.
 */
export function useWaiting(): number | undefined {
  const cache = useQueryClient().getQueryCache();
  return useSyncExternalStore(
    (changed) => cache.subscribe(changed),
    () => {
      const overview = cache.find<{ reviewCount: number }>({
        queryKey: [...keys.months, "overview"],
      });
      const totals = cache.find<{ count: number }>({
        queryKey: keys.total({ needsReview: "1" }),
      });
      const heard = [
        {
          at: overview?.state.dataUpdatedAt,
          n: overview?.state.data?.reviewCount,
        },
        { at: totals?.state.dataUpdatedAt, n: totals?.state.data?.count },
      ].filter((one) => one.n !== undefined);
      return heard.toSorted((a, b) => b.at! - a.at!)[0]?.n;
    },
  );
}
