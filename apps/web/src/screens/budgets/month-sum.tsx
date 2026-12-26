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
  /** The part of it that was bills. */
  billsPaidCents: number;
  /** The part of it that was bought in an earlier month and spread into this. */
  earlierCents: number;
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
  part,
  total,
  signed,
  tone,
}: {
  label: ReactNode;
  cents: number;
  sign?: string;
  /** Already inside the row above it. */
  part?: boolean;
  total?: boolean;
  signed?: boolean;
  tone?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-6",
        part ? "pl-4 text-micro text-ink-3" : "pt-1.5 text-small text-ink-2",
        total &&
          "mt-1.5 border-t border-line-strong font-semibold text-ink first:mt-0 first:border-0",
      )}
    >
      <dt>{label}</dt>
      <dd
        className={cn(
          "tabular whitespace-nowrap",
          !part && "font-semibold text-ink",
          tone,
        )}
      >
        {sign && `${sign} `}
        <MoneyAmount cents={cents} kind={signed ? "delta" : "balance"} />
      </dd>
    </div>
  );
}

/**
 * The month as one sum, from what was spent to what is left, so every figure
 * can be checked against the one above it. Indented rows are parts, not steps.
 */
export function MonthSum(p: MonthSumProps) {
  const over = p.freeCents < 0;
  const open = p.toComeCents !== 0 || p.backCents !== 0;
  const name = monthName(p.month);
  return (
    <dl
      aria-label="How it adds up"
      className="w-full md:w-80 md:shrink-0 max-md:border-t max-md:border-line-strong max-md:pt-1.5"
    >
      <Row
        label={p.done ? `Spent in ${name}` : "Spent so far"}
        cents={p.spentCents}
      />
      {p.billsPaidCents !== 0 && (
        <>
          <Row part label="Bills" cents={p.billsPaidCents} />
          <Row
            part
            label="Everything else"
            cents={p.spentCents - p.billsPaidCents}
          />
        </>
      )}
      {/* Out of the column: it is inside the rows above, not one more to add. */}
      {p.earlierCents !== 0 && (
        <div className="pt-0.5 pl-4 text-micro text-ink-3">
          <dt className="inline">Of that, spread from earlier months:</dt>{" "}
          <dd className="tabular inline whitespace-nowrap">
            <MoneyAmount cents={p.earlierCents} />
          </dd>
        </div>
      )}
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
      <Row label="Budgeted" cents={p.budgetCents} />
      {p.rolledOverCents !== 0 && (
        <Row
          part
          label={`Set for ${name}`}
          cents={p.budgetCents - p.rolledOverCents}
        />
      )}
      {/* Said even when it is nothing, so nobody has to wonder. */}
      <Row
        part
        label="Rolled over from earlier months"
        cents={p.rolledOverCents}
        signed={p.rolledOverCents !== 0}
      />
      <Row
        total
        label={over ? "Over by" : p.done ? "Left over" : "Free to spend"}
        cents={Math.abs(p.freeCents)}
        tone={over ? "text-over" : undefined}
      />
    </dl>
  );
}
