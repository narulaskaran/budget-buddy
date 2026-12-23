import { AlertIcon, CheckIcon, ClockIcon } from "@/components/icons";
import { budgetStatus, type BudgetNumbers } from "@/lib/budget";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { Category } from "@/types";
import { CategoryMark } from "./category.tsx";
import { MoneyAmount } from "./money-amount.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

const look = {
  used: { fill: "bg-ink-3", text: "text-ink-2", Icon: CheckIcon },
  over: { fill: "bg-over", text: "text-over", Icon: AlertIcon },
  near: { fill: "bg-warn", text: "text-warn", Icon: AlertIcon },
  fast: { fill: "bg-ink-3", text: "text-ink-2", Icon: ClockIcon },
  ok: { fill: "bg-good", text: "text-good", Icon: CheckIcon },
};

const percent = (part: number, whole: number) =>
  `${whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0}%`;

/**
 * Spend against a budget. Over budget, the track is the spend and the notch is
 * where the budget ended. A bill to come is the pale part; a payback on its way
 * is taken off the fill.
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
  const header = (
    <span className="flex items-center gap-2.5">
      <CategoryMark category={category} size="sm" />
      <span
        className="line-clamp-2 min-w-0 flex-1 font-medium break-words"
        title={category.name}
      >
        {category.name}
      </span>
      <span className="text-small whitespace-nowrap text-ink-3">
        <MoneyAmount cents={spentCents} className="font-semibold text-ink" />
        {effective !== null && (
          <>
            {" of "}
            <MoneyAmount cents={effective} display="auto" />
          </>
        )}
      </span>
    </span>
  );

  if (status === "unbudgeted")
    return (
      <div data-budget={status}>
        {header}
        <div className="mt-2 h-2 rounded-full border border-dashed border-control" />
        <p className="mt-1.5 text-micro text-ink-3">No budget set</p>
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
  ].filter(Boolean);

  return (
    <div data-budget={status}>
      {header}
      <div
        role="meter"
        aria-label={`${category.name} budget`}
        aria-valuemin={0}
        // Over budget, the scale is the spend, so the value stays in range.
        aria-valuemax={scale}
        aria-valuenow={Math.max(spent, 0)}
        aria-valuetext={`${formatMoney(spentCents)} of ${formatMoney(total)}. ${[words, ...notes].join(", ")}`}
        data-mark="track"
        className="relative mt-2 h-2 rounded-full bg-sunken"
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
          className={cn("grow-x absolute inset-y-0 left-0 rounded-full", fill)}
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
      <p className="mt-1.5 flex items-center justify-between gap-3 text-micro">
        <span
          className={cn("inline-flex items-center gap-1 font-medium", text)}
        >
          <Icon width="12" height="12" strokeWidth="2.2" />
          {words}
        </span>
        {notes.length > 0 && (
          <span className="tabular text-right text-ink-3">
            {notes.join(", ")}
          </span>
        )}
      </p>
    </div>
  );
}

export function BudgetBarSkeleton() {
  return (
    <div>
      <div className="flex h-7 items-center gap-2.5">
        <Skeleton className="size-7 rounded-full" />
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="ml-auto h-3.5 w-24" />
      </div>
      <Skeleton className="mt-2 h-2 rounded-full" />
      <div className="mt-1.5 flex h-4 items-center">
        <Skeleton className="h-2.5 w-20" />
      </div>
    </div>
  );
}
