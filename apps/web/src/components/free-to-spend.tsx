import type { ReactNode } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { MINUS, formatMoney } from "@/lib/money";
import { monthName } from "@/lib/date";
import { cn } from "@/lib/utils";
import { Verdict } from "./statement.tsx";
import { MoneyAmount } from "./money-amount.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

export interface FreeToSpendProps {
  month: string;
  freeCents: number;
  budgetCents: number;
  /** Net spend, bills included. */
  spentCents: number;
  /** Bills not paid yet less paybacks expected: below 0 when more is due back. */
  toComeCents: number;
  daysLeft: number;
  /** Spending is well ahead of an even pace. */
  ahead?: boolean;
  /** A fuller sum beside the figure, where the row is the page's whole width. */
  sum?: ReactNode;
  className?: string;
  /** Where each part of the sum came from. */
  links?: { budgeted: LinkProps; spent: LinkProps; toCome: LinkProps };
}

const shape = (wide?: boolean) =>
  wide
    ? "flex flex-wrap items-center justify-between gap-x-12 gap-y-3"
    : "flex flex-col";
const sumShape = "mt-auto border-t border-line-strong pt-3 max-md:mt-3";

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
  spentCents,
  toComeCents,
  daysLeft,
  ahead,
  sum: fuller,
  className,
  links,
}: FreeToSpendProps) {
  const wide = fuller !== undefined;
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
    { ...takes(spentCents, "spent"), link: links?.spent },
    ...(toComeCents
      ? [
          {
            ...takes(toComeCents, "still to come", "expected back"),
            link: links?.toCome,
          },
        ]
      : []),
  ];
  const rushed = !!ahead && !over && !done;
  return (
    <div className={cn(shape(wide), className)}>
      <div className={cn(wide && "min-w-0 flex-1 basis-72")}>
        <div className="flex flex-wrap items-center gap-x-3">
          <p className="font-medium">
            {over ? "Over for" : done ? "Left over in" : "Free to spend in"}{" "}
            {monthName(month)}
          </p>
          <Verdict tone={over ? "over" : rushed ? "warn" : "good"}>
            {over ? "Over budget" : rushed ? "Running ahead" : "On track"}
          </Verdict>
        </div>
        <p className="@container mt-1">
          <MoneyAmount cents={Math.abs(freeCents)} size="hero" />
        </p>
        <p className="mt-1.5 text-ink-2">
          {done ? (
            "The month is over."
          ) : over ? (
            `${daysLeft} ${daysLeft === 1 ? "day" : "days"} left in ${monthName(month)}.`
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
      </div>
      {fuller ?? (
        <dl
          aria-label="How it adds up"
          className={cn(
            "flex w-fit max-w-full items-stretch gap-3 sm:gap-4",
            sumShape,
          )}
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
                  "tabular font-semibold whitespace-nowrap",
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
      )}
    </div>
  );
}

export function FreeToSpendSkeleton({
  wide,
  className,
}: {
  wide?: boolean;
  className?: string;
}) {
  return (
    <div className={cn(shape(wide), className)}>
      <div className={cn(wide && "min-w-0 flex-1 basis-72")}>
        <div className="flex h-[1.40625rem] items-center">
          <Skeleton className="h-3.5 w-44" />
        </div>
        <div className="@container mt-1">
          {/* As tall as a figure in the thousands. */}
          <div className="flex h-[calc(min(var(--text-hero),22.7cqi)*1.0)] items-center">
            <Skeleton className="h-3/4 w-56 rounded-control" />
          </div>
        </div>
        <div className="mt-1.5 flex h-[1.40625rem] items-center">
          <Skeleton className="h-3.5 w-64" />
        </div>
      </div>
      <div
        className={wide ? "h-52 w-full md:w-80" : cn("h-[3.25rem]", sumShape)}
      >
        <Skeleton className={wide ? "size-full rounded-control" : "h-8 w-64"} />
      </div>
    </div>
  );
}
