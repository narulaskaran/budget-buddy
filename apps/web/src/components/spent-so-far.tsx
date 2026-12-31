import { Link, type LinkProps } from "@tanstack/react-router";
import { monthName, shortMonthName } from "@/lib/date";
import { formatMoney } from "@/lib/money";
import { Verdict } from "./statement.tsx";
import { cn } from "@/lib/utils";
import { sumLink } from "./free-to-spend.tsx";
import { MoneyAmount } from "./money-amount.tsx";

/** "Dec, Jan and Feb". */
export const monthList = (months: readonly string[]) =>
  months.length > 3
    ? `${shortMonthName(months[0]!)}–${shortMonthName(months.at(-1)!)}`
    : new Intl.ListFormat("en-US").format(months.map(shortMonthName));

/**
 * The answer until there are budgets: what's been spent this month, including bills, against what's usual by this day.
 */
export function SpentSoFar({
  month,
  spentCents,
  usualByNowCents,
  averageCents,
  averageMonths,
  spent,
  className,
}: {
  month: string;
  spentCents: number;
  /** Null, like the average, until one whole month is behind you. */
  usualByNowCents: number | null;
  averageCents: number | null;
  averageMonths: string[];
  /** Where the spending is listed. */
  spent?: LinkProps;
  className?: string;
}) {
  const gap = usualByNowCents === null ? 0 : usualByNowCents - spentCents;
  const sum = [
    { cents: usualByNowCents, label: "usual by now" },
    { cents: averageCents, label: `${averageMonths.length}-month average` },
  ];
  return (
    <div className={cn("flex flex-col", className)}>
      <div className="flex flex-wrap items-center gap-x-3">
        <p className="font-medium">
          {spent ? (
            <Link {...spent} className="hover:underline">
              Spent in {monthName(month)}
            </Link>
          ) : (
            `Spent in ${monthName(month)}`
          )}
        </p>
        {usualByNowCents !== null && (
          <Verdict tone={gap < 0 ? "warn" : "good"}>
            {gap < 0 ? "More than usual" : "On track"}
          </Verdict>
        )}
      </div>
      <p className="@container mt-1">
        <MoneyAmount cents={spentCents} size="hero" />
      </p>
      <p className="mt-1.5 text-ink-2">
        {usualByNowCents === null ? (
          "After one whole month, you’ll see it against your average."
        ) : gap === 0 ? (
          "Exactly what’s usual by now."
        ) : (
          <>
            <strong className="tabular font-semibold text-ink">
              {formatMoney(Math.abs(gap), "balance", "auto")}{" "}
              {gap > 0 ? "less" : "more"}
            </strong>{" "}
            than usual by now.
          </>
        )}
      </p>
      {averageCents !== null && (
        <>
          <dl
            aria-label="What it’s compared with"
            className="mt-3 flex w-fit max-w-full items-stretch gap-6 border-t border-line-strong pt-3"
          >
            {sum.map((part) => (
              <div key={part.label} className="flex flex-col-reverse">
                <dt className="text-micro text-ink-3">{part.label}</dt>
                <dd className="tabular text-body font-semibold whitespace-nowrap">
                  <MoneyAmount cents={part.cents} display="auto" />
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-micro text-ink-3">
            The average of {monthList(averageMonths)}.{" "}
            <Link to="/budgets" className={`relative ${sumLink}`}>
              Set a budget
            </Link>{" "}
            to see what’s free to spend.
          </p>
        </>
      )}
    </div>
  );
}
