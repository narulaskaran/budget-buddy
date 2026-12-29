import { usePhone } from "@/lib/use-media";
import type { ReactNode } from "react";
import { MoneyAmount } from "@/components/money-amount";
import { monthName } from "@/lib/date";
import { MINUS } from "@/lib/money";
import { cn } from "@/lib/utils";

export type MonthSumProps = {
  month: string;
  /** The month is over. */
  done: boolean;
  /** Every purchase and bill counted this month, less refunds and paybacks. */
  spentCents: number;
  /** Bills not paid yet. */
  toComeCents: number;
  /** Paybacks not here yet. Positive. */
  backCents: number;
  /** After what rolled over. */
  budgetCents: number;
  /** Below 0 when earlier months went over. */
  rolledOverCents: number;
  freeCents: number;
};

function Row({
  label,
  cents,
  sign,
  total,
  tone,
}: {
  label: ReactNode;
  cents: number;
  sign?: string;
  total?: boolean;
  tone?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-6 pt-1.5 text-small text-ink-2",
        total &&
          "mt-1.5 border-t border-line-strong font-semibold text-ink first:mt-0 first:border-0",
      )}
    >
      <dt>{label}</dt>
      <dd
        className={cn("tabular whitespace-nowrap font-semibold text-ink", tone)}
      >
        {sign && `${sign} `}
        <MoneyAmount cents={cents} />
      </dd>
    </div>
  );
}

/**
 * The month as one sum, from what was spent to what is left, so every figure
 * can be checked against the one above it.
 */
export function MonthSum(p: MonthSumProps) {
  const over = p.freeCents < 0;
  const open = p.toComeCents !== 0 || p.backCents !== 0;
  const name = monthName(p.month);
  const sum = (
    <dl
      aria-label="How it adds up"
      className="w-full md:w-80 md:shrink-0 max-md:border-t max-md:border-line-strong max-md:pt-1.5"
    >
      <Row
        label={p.done ? `Spent in ${name}` : "Spent so far"}
        cents={p.spentCents}
      />
      {p.toComeCents !== 0 && (
        <Row
          label={p.done ? "Bills not paid" : "Bills still to come"}
          sign="+"
          cents={p.toComeCents}
        />
      )}
      {p.backCents !== 0 && (
        <Row
          label="Expected back"
          sign={MINUS}
          cents={p.backCents}
          tone="text-good"
        />
      )}
      {open && (
        <Row
          total
          label={`Net for ${name}`}
          cents={p.spentCents + p.toComeCents - p.backCents}
        />
      )}
      <Row
        label={`Budget for ${name}`}
        cents={p.budgetCents - p.rolledOverCents}
      />
      {/* Said even when it is nothing, so nobody has to wonder. */}
      <Row
        label="Rolled over from earlier months"
        sign={
          p.rolledOverCents < 0
            ? MINUS
            : p.rolledOverCents > 0
              ? "+"
              : undefined
        }
        cents={Math.abs(p.rolledOverCents)}
      />
      <Row
        total
        label={over ? "Over by" : p.done ? "Left over" : "Free to spend"}
        cents={Math.abs(p.freeCents)}
        tone={over ? "text-over" : undefined}
      />
    </dl>
  );

  const phone = usePhone();
  if (!phone) return sum;
  return (
    <details className="group w-full border-t border-line-strong">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-small">
        <span className="group-open:hidden">
          Spent <MoneyAmount cents={p.spentCents} className="font-semibold" />
        </span>
        <span className="ml-auto font-semibold text-accent-ink">
          {name} breakdown{" "}
          <span
            aria-hidden="true"
            className="inline-block group-open:rotate-180"
          >
            ⌄
          </span>
        </span>
      </summary>
      {sum}
    </details>
  );
}
