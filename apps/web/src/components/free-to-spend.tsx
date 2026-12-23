import { Link, type LinkProps } from "@tanstack/react-router";
import { MINUS, formatMoney } from "@/lib/money";
import { monthName } from "@/lib/date";
import { cn } from "@/lib/utils";
import { Answer } from "./answer.tsx";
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
  /** Spending is well ahead of an even pace. */
  ahead?: boolean;
  className?: string;
  /** Where each part of the sum came from. */
  links?: { budgeted: LinkProps; bills: LinkProps; spent: LinkProps };
}

/** A quiet link: the whole part of the sum is its target. */
export const sumLink =
  "underline decoration-line-strong underline-offset-4 before:absolute before:-inset-x-1 before:-inset-y-1.5 before:rounded-tag hover:text-ink hover:decoration-current";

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
  ahead,
  className,
  links,
}: FreeToSpendProps) {
  const over = freeCents < 0;
  const done = daysLeft === 0;
  const perDay = Math.floor(Math.max(0, freeCents) / Math.max(1, daysLeft));
  // A month refunded beyond its spending adds back: never two minus signs.
  const takes = (cents: number, label: string, back = "refunded") =>
    cents < 0
      ? { sign: "+", cents: -cents, label: back }
      : { sign: MINUS, cents, label };
  const sum = [
    {
      sign: "",
      cents: budgetCents,
      label: "budgeted",
      link: links?.budgeted,
    },
    { ...takes(billsCents, "bills", "credits"), link: links?.bills },
    { ...takes(spentCents, "spent"), link: links?.spent },
  ];
  const rushed = !!ahead && !over && !done;
  return (
    <Answer
      tone={over ? "over" : rushed ? "warn" : "good"}
      className={className}
    >
      <p className="text-body font-medium">
        {over ? "Over for" : done ? "Left over in" : "Free to spend in"}{" "}
        {monthName(month)}
      </p>
      <p className="@container mt-3 -ml-0.5">
        <MoneyAmount cents={Math.abs(freeCents)} size="hero" />
      </p>
      <p className="mt-2.5 text-body text-ink-2">
        {done ? (
          "The month is over."
        ) : over ? (
          "Spending from here comes out of next month’s room."
        ) : (
          <>
            {rushed && "Running ahead. "}About{" "}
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
        {sum.map((part, index) => (
          // The sign hangs in its own column, so each label starts under its number.
          <div
            key={index}
            className={cn(
              "relative flex flex-col-reverse",
              part.sign && "pl-4 sm:pl-5",
            )}
          >
            <dt className="text-micro text-ink-3">
              {part.link ? (
                <Link {...part.link} className={sumLink}>
                  {part.label}
                </Link>
              ) : (
                part.label
              )}
            </dt>
            {/* A click on the number falls through to the link around it. */}
            <dd
              className={cn(
                "tabular text-body font-semibold whitespace-nowrap",
                part.link && "pointer-events-none",
              )}
            >
              {part.sign && (
                <span className="absolute top-0 left-0 font-normal text-ink-3">
                  {part.sign}
                </span>
              )}
              <MoneyAmount cents={part.cents} display="auto" />
            </dd>
          </div>
        ))}
      </dl>
    </Answer>
  );
}

export function FreeToSpendSkeleton({ className }: { className?: string }) {
  return (
    <Answer tone="plain" className={className}>
      <div className="flex h-[1.40625rem] items-center">
        <Skeleton className="h-3.5 w-44" />
      </div>
      <div className="@container mt-3">
        {/* As tall as a figure in the thousands. */}
        <div className="flex h-[calc(min(var(--text-hero),26.3cqi)*0.98)] items-center">
          <Skeleton className="h-3/4 w-56 rounded-control" />
        </div>
      </div>
      <div className="mt-2.5 flex h-[1.40625rem] items-center">
        <Skeleton className="h-3.5 w-64" />
      </div>
      <div className="mt-4 h-[3.25rem] border-t border-line pt-3">
        <Skeleton className="h-8 w-64" />
      </div>
    </Answer>
  );
}
