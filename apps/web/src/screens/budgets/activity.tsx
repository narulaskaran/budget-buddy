// Where a category's money went this month, above the amount that limits it.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BudgetBar } from "@/components/budget-bar";
import { MoneyAmount } from "@/components/money-amount";
import { Button, buttonClass } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, keys, unwrap } from "@/lib/api";
import { monthName, shortDate } from "@/lib/date";
import { monthDates } from "@/lib/months";
import { meta } from "../shared";
import type { Line } from "./view";

const SHOWN = 5;

export function CategoryActivity({
  line,
  month,
}: {
  line: Line;
  month: string;
}) {
  // The month a payment counts in, which for a spread one is not its own.
  const search = {
    ...monthDates(month),
    date: "budget",
    categories: line.category.id,
  } as const;
  const list = useQuery({
    queryKey: keys.list({ ...search, limit: SHOWN }),
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/v1/transactions", {
          signal,
          params: { query: { ...search, limit: SHOWN } },
        }),
      ),
  });
  const totals = useQuery({
    queryKey: keys.total(search),
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/v1/transactions/totals", {
          signal,
          params: { query: search },
        }),
      ),
  });
  const rows = list.data?.items;
  const count = totals.data?.count ?? 0;
  const name = monthName(month);
  return (
    <section aria-label={`${line.category.name} in ${name}`}>
      {line.budgeted && <BudgetBar {...line} />}
      <h3 className="mt-5 text-small font-semibold first:mt-0">
        Spent in {name}
      </h3>
      {list.isError && !rows ? (
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className={meta}>Couldn’t load these. Your data is fine.</p>
          <Button size="sm" onClick={() => void list.refetch()}>
            Try again
          </Button>
        </div>
      ) : !rows ? (
        <div role="status" aria-label="Loading" className="mt-1">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex h-11 items-center justify-between">
              <Skeleton className="h-3.5 w-36" />
              <Skeleton className="h-3.5 w-14" />
            </div>
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className={"mt-1 " + meta}>Nothing yet.</p>
      ) : (
        <ul className="mt-1 divide-y divide-line">
          {rows.map((row) => (
            <li key={row.id}>
              <Link
                to="/transactions/$id"
                params={{ id: row.id }}
                search={search}
                data-spent={row.id}
                className="flex min-h-11 items-center gap-3 rounded-control hover:bg-hover"
              >
                <span className="tabular w-12 shrink-0 text-small text-ink-3">
                  {shortDate(row.date)}
                </span>
                <span className="min-w-0 flex-1 truncate">{row.merchant}</span>
                <MoneyAmount cents={row.amountCents} kind="flow" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {count > SHOWN && (
        <Link
          to="/transactions"
          search={search}
          className={
            buttonClass({ size: "sm", variant: "quiet" }) + " mt-1 -ml-3"
          }
        >
          See all {count.toLocaleString("en-US")} in {name}
        </Link>
      )}
    </section>
  );
}
