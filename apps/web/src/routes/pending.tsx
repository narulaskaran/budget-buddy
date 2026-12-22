import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";

/** Stands in for a page whose code is still on the way. */
export function PendingPage() {
  return (
    <div role="status">
      <span className="sr-only">Loading the page</span>
      <Skeleton className="mb-8 h-9 w-48" />
      <Panel className="flex flex-col gap-4 p-5">
        <Skeleton className="h-3.5 w-2/5" />
        <Skeleton className="h-14 w-3/5 rounded-control" />
        <Skeleton className="h-3.5 w-1/2" />
      </Panel>
    </div>
  );
}
