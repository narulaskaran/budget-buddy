import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Panel } from "@/components/ui/panel";
import { ErrorState, EmptyState } from "@/components/ui/states";
import { MoneyAmount } from "@/components/money-amount";
export type Status = {
  status: "ready" | "loading" | "empty" | "failed";
  retry: () => void;
};
export function Content({
  status,
  retry,
  children,
  empty,
  action,
  loading,
  art,
  hint = "Start here when you’re ready.",
}: {
  art?: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  empty: string;
  action?: ReactNode;
  loading?: ReactNode;
} & Status) {
  if (status === "loading")
    return (
      loading ?? (
        <div className="grid gap-4" role="status" aria-label="Loading">
          <Skeleton className="h-24 w-2/3" />
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      )
    );
  if (status === "failed")
    return (
      <ErrorState title="Couldn’t load this view" onRetry={retry}>
        Your data is safe. Check your connection and try again.
      </ErrorState>
    );
  if (status === "empty")
    return (
      <Panel>
        <EmptyState
          art={art}
          title={empty}
          actions={action}
          className="py-10 md:py-16"
        >
          {hint}
        </EmptyState>
      </Panel>
    );
  return children;
}
export function Figure({
  label,
  cents,
}: {
  label: string;
  cents: number | null;
}) {
  return (
    <div>
      <p className="text-small font-medium text-ink-2">{label}</p>
      <MoneyAmount
        cents={cents}
        size={Math.abs(cents ?? 0) > 9999999 ? "figure" : "large"}
      />
    </div>
  );
}
export const row = "flex flex-wrap items-center justify-between gap-3";
export const stack = "grid min-w-0 gap-4";
export const list = "divide-y divide-line px-4 md:px-6";
export const meta = "text-small text-ink-2";
