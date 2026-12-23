import type { ReactNode } from "react";
import {
  ArrowDownIcon,
  ClockIcon,
  EyeOffIcon,
  RecurringIcon,
  RefundIcon,
  SplitIcon,
  TransferIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import type { Txn } from "@/types";
import { CategoryMark } from "./category.tsx";
import { MoneyAmount } from "./money-amount.tsx";
import { Tag } from "./tag.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

const tagIcon = { width: 12, height: 12, strokeWidth: 2 } as const;

function tags(txn: Txn): ReactNode[] {
  return [
    txn.currency && <Tag key="currency">{txn.currency}</Tag>,
    txn.needsReview && (
      <Tag key="review" tone="accent">
        Review
      </Tag>
    ),
    txn.pending && (
      <Tag key="pending" icon={<ClockIcon {...tagIcon} />}>
        Pending
      </Tag>
    ),
    txn.excluded && (
      <Tag key="excluded" icon={<EyeOffIcon {...tagIcon} />}>
        Excluded
      </Tag>
    ),
    txn.transfer && (
      <Tag key="transfer" icon={<TransferIcon {...tagIcon} />}>
        Transfer
      </Tag>
    ),
    txn.refund && (
      <Tag key="refund" tone="good" icon={<RefundIcon {...tagIcon} />}>
        Refund
      </Tag>
    ),
    txn.recurring && (
      <Tag key="recurring" icon={<RecurringIcon {...tagIcon} />}>
        Recurring
      </Tag>
    ),
    txn.spreadMonths ? (
      <Tag key="spread">Spread · {txn.spreadMonths} mo</Tag>
    ) : null,
    txn.splits && txn.splits.length > 1 && (
      <Tag key="split" icon={<SplitIcon {...tagIcon} />}>
        Split {txn.splits.length} ways
      </Tag>
    ),
  ].filter(Boolean);
}

function subtitle(txn: Txn): string {
  if (txn.splits)
    return txn.splits
      .map((part) => part.category?.name ?? "Uncategorized")
      .join(", ");
  if (txn.category) return txn.category.name;
  if (txn.transfer) return "Between accounts";
  if (txn.income) return "Income";
  return "Uncategorized";
}

/**
 * One line of the ledger: mark, merchant, what it is, amount. The amount never
 * shrinks; the names give way. With `onSelect` the whole row is a button.
 */
export function TransactionRow({
  txn,
  onSelect,
  selected,
  date,
  action,
  filing,
}: {
  txn: Txn;
  onSelect?: (txn: Txn) => void;
  selected?: boolean;
  /** Shown before the account when rows are not grouped by day. */
  date?: string;
  /** A trailing control, outside the row's own button. */
  action?: ReactNode;
  /**
   * The category as a control of its own, in a column on a wide screen. The
   * line under the name says it everywhere else.
   */
  filing?: ReactNode;
}) {
  const marks = tags(txn);
  const quiet = txn.excluded;
  const body = (
    <>
      <CategoryMark
        category={txn.category}
        pending={txn.pending}
        other={
          txn.income ? (
            <ArrowDownIcon />
          ) : txn.transfer ? (
            <TransferIcon />
          ) : undefined
        }
        className={cn(quiet && "grayscale")}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-3">
          <span
            title={txn.merchant}
            className={cn(
              // A phone gives a long name a second line before cutting it.
              "line-clamp-2 min-w-0 flex-1 font-medium break-words sm:line-clamp-1",
              filing && "xl:mr-auto xl:max-w-[42%]",
              quiet && "text-ink-3",
            )}
          >
            {txn.merchant}
          </span>
          <MoneyAmount
            cents={txn.amountCents}
            kind="flow"
            size="row"
            neutral={txn.transfer || quiet}
            className={cn(
              txn.transfer && "text-ink-2",
              quiet && "font-medium text-ink-3",
              txn.pending && "font-medium text-ink-2",
            )}
          />
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-small text-ink-3",
              filing && "xl:mr-auto xl:max-w-[42%]",
            )}
          >
            {date && `${date} · `}
            {txn.about && `“${txn.about}” · `}
            <span className={cn(filing && "xl:hidden")}>
              {subtitle(txn)}
              <span className="max-sm:hidden">{" · "}</span>
            </span>
            <span className="max-sm:hidden">
              {txn.account}
              {txn.tags?.map((tag) => ` · #${tag}`)}
            </span>
          </span>
          {marks.length > 0 && (
            <span className="flex shrink-0 items-center gap-1">
              {/* A phone has room for one tag; the drawer shows the rest. */}
              {marks.map((mark, index) => (
                <span key={index} className={cn(index > 0 && "max-sm:sr-only")}>
                  {mark}
                </span>
              ))}
            </span>
          )}
        </span>
      </span>
    </>
  );
  const layout =
    "flex min-h-15 min-w-0 flex-1 items-center gap-3 py-2 text-left";
  return (
    <div
      data-row
      data-txn={txn.id}
      data-selected={selected || undefined}
      className={cn(
        "relative flex items-center gap-2 px-4 md:px-5",
        "data-selected:bg-accent-wash data-selected:before:absolute data-selected:before:inset-y-2 data-selected:before:left-0 data-selected:before:w-1 data-selected:before:rounded-r-full data-selected:before:bg-accent-ink",
        onSelect && "hover:bg-hover",
      )}
    >
      {onSelect ? (
        <button
          type="button"
          className={cn(layout, "rounded-control")}
          aria-current={selected || undefined}
          onClick={() => onSelect(txn)}
        >
          {body}
        </button>
      ) : (
        <div className={layout}>{body}</div>
      )}
      {filing && (
        <div className="absolute inset-y-0 left-1/2 hidden items-center xl:flex">
          {filing}
        </div>
      )}
      {action}
    </div>
  );
}

/** Same height and columns as a row, so nothing moves when data arrives. */
export function TransactionRowSkeleton() {
  return (
    <div className="flex min-h-15 items-center gap-3 px-4 py-2 md:px-5">
      <Skeleton className="size-10 rounded-full" />
      <span className="flex-1">
        <span className="flex h-6 items-center justify-between">
          <Skeleton className="h-3.5 w-2/5" />
          <Skeleton className="h-3.5 w-16" />
        </span>
        <span className="mt-0.5 flex h-5 items-center">
          <Skeleton className="h-3 w-1/4" />
        </span>
      </span>
    </div>
  );
}
