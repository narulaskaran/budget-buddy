import { AlertIcon, CheckIcon, ClockIcon } from "@/components/icons";
import { budgetStatus, type BudgetNumbers } from "@/lib/budget";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { Category } from "@/types";
import { CategoryMark } from "./category.tsx";
import { MoneyAmount } from "./money-amount.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

const look = {
  used: { fill: "bg-accent", text: "text-ink-2", Icon: CheckIcon },
  over: { fill: "bg-over-mark", text: "text-over", Icon: AlertIcon },
  near: { fill: "bg-warn-mark", text: "text-warn", Icon: AlertIcon },
  fast: { fill: "bg-accent", text: "text-ink-2", Icon: ClockIcon },
  ok: { fill: "bg-accent", text: "text-ink-2", Icon: CheckIcon },
};

/**
 * What is left is what people look for, so it stands by the name. With room,
 * one line of a table: name, bar, spent of the budget, left. Without, the name
 * and what is left, the bar, then the rest.
 */
export const budgetColumns =
  "@min-[40rem]:grid-cols-[1.75rem_minmax(0,1fr)_minmax(0,1.1fr)_10.5rem_9rem] @min-[40rem]:gap-x-4";
const shape = cn(
  "grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-x-3",
  budgetColumns,
);
const track =
  "relative col-span-2 col-start-2 my-1.5 h-1.5 rounded-full @min-[40rem]:col-span-1 @min-[40rem]:col-start-3 @min-[40rem]:row-start-1 @min-[40rem]:my-0";
const under =
  "text-small text-ink-3 @min-[40rem]:col-start-3 @min-[40rem]:row-start-2";

const percent = (part: number, whole: number) =>
  `${whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0}%`;

/**
 * Spend against a budget. Over budget, the track is the spend and the notch is
 * where the budget ended. A bill to come is the pale part; a payback on its way
 * is taken off the fill. In a wide column it is one line of a table.
 */
export function BudgetBar({
  category,
  ...numbers
}: BudgetNumbers & { category: Category }) {
  const { status, effective, left, spent } = budgetStatus(numbers);
  const {
    spentCents,
    budgetCents,
    rolloverCents = 0,
    expectedCents = 0,
  } = numbers;
  const toCome = Math.max(0, expectedCents);
  const name = (
    <>
      <CategoryMark
        category={category}
        size="sm"
        className="row-span-3 self-start @min-[40rem]:row-span-2 @min-[40rem]:self-center"
      />
      <span
        className="line-clamp-2 min-w-0 font-medium break-words @min-[40rem]:row-span-2"
        title={category.name}
      >
        {category.name}
      </span>
    </>
  );
  const amounts = (
    <span className="text-small whitespace-nowrap text-ink-3 @min-[40rem]:col-start-4 @min-[40rem]:row-span-2 @min-[40rem]:row-start-1 @min-[40rem]:text-right">
      <MoneyAmount cents={spentCents} className="font-medium text-ink-2" />
      {effective !== null && (
        <>
          {" of "}
          <MoneyAmount cents={effective} display="auto" />
        </>
      )}
    </span>
  );

  if (status === "unbudgeted")
    return (
      <div data-budget={status} className="@container">
        <div className={shape}>
          {name}
          <span className="text-small text-ink-3 @min-[40rem]:col-start-5 @min-[40rem]:row-span-2 @min-[40rem]:row-start-1 @min-[40rem]:text-right">
            No budget set
          </span>
          <div
            className={cn(
              track,
              "border border-dashed border-control @min-[40rem]:row-span-2",
            )}
          />
          <span className="col-start-2 @min-[40rem]:contents">{amounts}</span>
        </div>
      </div>
    );

  const { fill, text, Icon } = look[status];
  const total = effective ?? 0;
  const scale = Math.max(total, spent + toCome, 1);
  const remaining = formatMoney(Math.abs(left ?? 0), "balance", "auto");
  const words = {
    used: toCome ? "All spoken for" : "All used",
    over: `${spent > total ? "Over" : "Heading over"} by ${remaining}`,
    near: `${remaining} left, nearly used`,
    fast: `${remaining} left, running ahead`,
    ok: `${remaining} left`,
  }[status];
  const notes = [
    expectedCents !== 0 &&
      `${formatMoney(Math.abs(expectedCents), "balance", "auto")} ${toCome ? "still to come" : "expected back"}`,
    rolloverCents !== 0 &&
      `${formatMoney(rolloverCents, "delta", "auto")} rolled over`,
    numbers.payoffMonths &&
      `${numbers.payoffMonths} ${numbers.payoffMonths === 1 ? "month" : "months"} of budget to pay it back`,
  ].filter(Boolean);

  // "$22.24 left, nearly used": the amount, then how that is.
  const [amount, how] = words.split(", ");
  return (
    <div data-budget={status} className="@container">
      <div className={shape}>
        {name}
        <span
          className={cn(
            "text-right font-semibold whitespace-nowrap @min-[40rem]:col-start-5 @min-[40rem]:row-start-1",
            !how && "@min-[40rem]:row-span-2",
            text,
            (status === "ok" || status === "fast") && "text-ink",
          )}
        >
          {(status === "over" || status === "near") && (
            <Icon
              width="14"
              height="14"
              strokeWidth="2.2"
              className="mr-1 inline align-[-0.1em]"
            />
          )}
          {amount}
        </span>
        <div
          role="meter"
          aria-label={`${category.name} budget`}
          aria-valuemin={0}
          // Over budget, the scale is the spend, so the value stays in range.
          aria-valuemax={scale}
          aria-valuenow={Math.max(spent, 0)}
          aria-valuetext={`${formatMoney(spentCents)} of ${formatMoney(total)}. ${[words, ...notes].join(", ")}`}
          data-mark="track"
          className={cn(
            track,
            "bg-sunken",
            !notes.length && "@min-[40rem]:row-span-2",
          )}
        >
          {rolloverCents > 0 && (
            <span
              data-mark="hatch"
              className="hatch absolute inset-y-0 rounded-r-full opacity-60"
              style={{
                left: percent(budgetCents ?? 0, scale),
                width: percent(rolloverCents, scale),
              }}
            />
          )}
          {toCome > 0 && (
            <span
              data-mark="to-come"
              className={cn(
                "absolute inset-y-0 left-0 rounded-full opacity-30",
                fill,
              )}
              style={{ width: percent(spent + toCome, scale) }}
            />
          )}
          <span
            data-mark="fill"
            className={cn(
              "grow-x absolute inset-y-0 left-0 rounded-full",
              fill,
            )}
            style={{ width: percent(spent, scale) }}
          />
          {status === "over" && total > 0 && (
            <span
              data-mark="notch"
              className="absolute -inset-y-px w-0.5 bg-surface"
              style={{ left: percent(total, scale) }}
            />
          )}
        </div>
        <div className="col-span-2 col-start-2 flex flex-wrap items-baseline justify-between gap-x-3 @min-[40rem]:contents">
          {amounts}
          {(how || notes.length > 0) && (
            <span className="flex flex-wrap gap-x-2 text-small @min-[40rem]:contents">
              {how && (
                <span
                  className={cn(
                    "@min-[40rem]:col-start-5 @min-[40rem]:row-start-2 @min-[40rem]:text-right @min-[40rem]:text-micro",
                    text,
                  )}
                >
                  {how}
                </span>
              )}
              {notes.length > 0 && (
                <span className={cn("tabular", under)}>{notes.join(", ")}</span>
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function BudgetBarSkeleton() {
  return (
    <div className="@container">
      <div className={shape}>
        <Skeleton className="row-span-3 size-7 self-start @min-[40rem]:row-span-1" />
        <div className="flex h-[1.40625rem] items-center">
          <Skeleton className="h-3.5 w-24" />
        </div>
        <Skeleton className="h-3.5 w-16 justify-self-end @min-[40rem]:col-start-5" />
        <Skeleton className={track} />
        <div className="col-start-2 flex h-[1.17875rem] items-center @min-[40rem]:col-start-4 @min-[40rem]:row-start-1 @min-[40rem]:justify-end">
          <Skeleton className="h-3 w-28" />
        </div>
      </div>
    </div>
  );
}
