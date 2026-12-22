import { MINUS, formatMoney } from "@/lib/money";
import { monthName } from "@/lib/date";
import { MoneyAmount } from "./money-amount.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

export interface FreeToSpendProps {
  month: string;
  freeCents: number;
  budgetCents: number;
  /** Recurring bills, paid and still to come. */
  billsCents: number;
  spentCents: number;
  daysLeft: number;
}

/**
 * The one answer: what's free to spend, what that is per day, and the sum that
 * makes it, so it can be checked by eye.
 */
export function FreeToSpend({
  month,
  freeCents,
  budgetCents,
  billsCents,
  spentCents,
  daysLeft,
}: FreeToSpendProps) {
  const over = freeCents < 0;
  const perDay = Math.floor(Math.max(0, freeCents) / Math.max(1, daysLeft));
  const sum = [
    { sign: "", cents: budgetCents, label: "budgeted" },
    { sign: MINUS, cents: billsCents, label: "bills" },
    { sign: MINUS, cents: spentCents, label: "spent" },
  ];
  return (
    <div>
      <p className="text-body font-medium text-ink-2">
        {over ? "Over for" : "Free to spend in"} {monthName(month)}
      </p>
      <p className="mt-3 -ml-0.5">
        <MoneyAmount
          cents={Math.abs(freeCents)}
          size="hero"
          className={over ? "text-over" : undefined}
        />
      </p>
      <p className="-mt-1.5 text-body text-ink-2">
        {over ? (
          "Spending from here comes out of next month’s room."
        ) : (
          <>
            About{" "}
            <strong className="tabular font-semibold text-ink">
              {formatMoney(perDay - (perDay % 100), "balance", "auto")} a day
            </strong>{" "}
            for the {daysLeft} {daysLeft === 1 ? "day" : "days"} left.
          </>
        )}
      </p>
      <dl
        aria-label="How it adds up"
        className="mt-4 flex w-fit max-w-full items-stretch gap-3 border-t border-line pt-3 sm:gap-4"
      >
        {sum.map((part) => (
          <div key={part.label} className="flex flex-col-reverse">
            <dt className="text-micro text-ink-3">{part.label}</dt>
            <dd className="tabular text-body font-semibold whitespace-nowrap">
              {part.sign && (
                <span className="mr-1 font-normal text-ink-3 sm:mr-2">
                  {part.sign}
                </span>
              )}
              <MoneyAmount cents={part.cents} display="auto" />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function FreeToSpendSkeleton() {
  return (
    <div>
      <div className="flex h-[1.40625rem] items-center">
        <Skeleton className="h-3.5 w-44" />
      </div>
      <div className="mt-3 flex h-[calc(var(--text-hero)*0.98)] items-center">
        <Skeleton className="h-3/4 w-56 rounded-control" />
      </div>
      <div className="-mt-1.5 flex h-[1.40625rem] items-center">
        <Skeleton className="h-3.5 w-64" />
      </div>
      <div className="mt-4 h-[3.25rem] border-t border-line pt-3">
        <Skeleton className="h-8 w-64" />
      </div>
    </div>
  );
}
