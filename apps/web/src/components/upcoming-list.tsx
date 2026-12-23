import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { dueIn, shortMonthName } from "@/lib/date";
import type { Category } from "@/types";
import { MoneyAmount } from "./money-amount.tsx";
import { Panel } from "./ui/panel.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

export interface UpcomingBill {
  id: string;
  name: string;
  date: string;
  /** What it costs. A share expected back is below zero. */
  cents: number;
  category: Category | null;
  /** Opens this recurring bill. */
  recurringId?: string;
  /** A charge somebody scheduled, not a bill's own estimate. */
  scheduled?: boolean;
}

/** Bills still to come, each under its own tear-off date. */
export function UpcomingList({
  bills,
  today,
  done = false,
}: {
  bills: UpcomingBill[];
  today: string;
  /** Bills are known, and this month's are all paid. */
  done?: boolean;
}) {
  if (bills.length === 0)
    return (
      <Panel className="p-5">
        <p className="text-heading">
          {done ? "Nothing left to pay" : "No bills on the way"}
        </p>
        <p className="text-small text-ink-3">
          {done
            ? "Every bill this month is taken care of."
            : "Recurring charges show here before they’re due."}
        </p>
      </Panel>
    );
  return (
    <Panel className="py-1">
      <ul>
        {bills.map((bill) => (
          <li
            key={bill.id}
            className="relative flex min-h-15 items-center gap-3 border-b border-line px-4 py-2 last:border-0 md:px-5"
          >
            <span
              aria-hidden="true"
              className="tabular flex size-10 shrink-0 flex-col items-center justify-center gap-0.5 rounded-control bg-sunken"
            >
              <span className="text-micro leading-none text-ink-3">
                {shortMonthName(bill.date)}
              </span>
              <span className="font-display text-[1.125rem] leading-none font-semibold">
                {Number(bill.date.slice(8))}
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-3">
                <span
                  className="min-w-0 flex-1 truncate font-medium"
                  title={bill.name}
                >
                  {bill.recurringId ? (
                    <Link
                      to="/recurring/$id"
                      params={{ id: bill.recurringId }}
                      className="before:absolute before:inset-0 before:rounded-control hover:underline"
                    >
                      {bill.name}
                    </Link>
                  ) : (
                    bill.name
                  )}
                </span>
                <MoneyAmount
                  cents={Math.abs(bill.cents)}
                  kind={bill.cents < 0 ? "flow" : undefined}
                  size="row"
                />
              </span>
              <span className="block truncate text-small text-ink-3">
                <span
                  className={cn(bill.date < today && "font-medium text-warn")}
                >
                  {bill.date < today
                    ? dueIn(bill.date, today)
                    : `${bill.cents < 0 ? "Expected back" : "Due"} ${dueIn(bill.date, today)}`}
                </span>
                {bill.scheduled && " · Scheduled"}
                {bill.category && ` · ${bill.category.name}`}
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
