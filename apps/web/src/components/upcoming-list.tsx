import { dueIn, shortMonthName } from "@/lib/date";
import type { Category } from "@/types";
import { MoneyAmount } from "./money-amount.tsx";
import { Panel } from "./ui/panel.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

export interface UpcomingBill {
  id: string;
  name: string;
  date: string;
  cents: number;
  category: Category;
}

/** Bills still to come, each under its own tear-off date. */
export function UpcomingList({
  bills,
  today,
}: {
  bills: UpcomingBill[];
  today: string;
}) {
  if (bills.length === 0)
    return (
      <Panel className="p-5">
        <p className="font-serif text-heading font-[560]">
          No bills on the way
        </p>
        <p className="text-small text-ink-3">
          Recurring charges show here before they’re due.
        </p>
      </Panel>
    );
  return (
    <Panel className="py-1">
      <ul>
        {bills.map((bill) => (
          <li
            key={bill.id}
            className="flex min-h-15 items-center gap-3 border-b border-line px-4 py-2 last:border-0 md:px-5"
          >
            <span
              aria-hidden="true"
              className="tabular flex size-10 shrink-0 flex-col items-center justify-center rounded-control bg-sunken leading-none"
            >
              <span className="text-micro text-ink-3">
                {shortMonthName(bill.date)}
              </span>
              <span className="font-serif text-heading font-semibold">
                {Number(bill.date.slice(8))}
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-3">
                <span
                  className="min-w-0 flex-1 truncate font-medium"
                  title={bill.name}
                >
                  {bill.name}
                </span>
                <MoneyAmount cents={bill.cents} size="row" />
              </span>
              <span className="block truncate text-small text-ink-3">
                Due {dueIn(bill.date, today)} · {bill.category.name}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function UpcomingListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <Panel className="py-1">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="flex h-15 items-center gap-3 border-b border-line px-4 last:border-0 md:px-5"
        >
          <Skeleton className="size-10 rounded-control" />
          <span className="flex-1">
            <Skeleton className="mb-2 h-3.5 w-2/5" />
            <Skeleton className="h-3 w-1/4" />
          </span>
          <Skeleton className="h-3.5 w-16" />
        </div>
      ))}
    </Panel>
  );
}
