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
import { flowWord } from "@/lib/money";
import { noCategory, typeOf } from "@/lib/txn-type";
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
      .map((part) => part.category?.name ?? noCategory(typeOf(txn)))
      .join(", ");
  if (txn.category) return txn.category.name;
  if (txn.transfer) return "Between accounts";
  if (txn.income) return "Income";
  return "Uncategorized";
}

/**
 * The ledger's columns on a wide screen: mark, merchant, category, account,
 * how it stands, amount, and room for one control.
 */
const columns =
  "xl:grid-cols-[1.75rem_minmax(0,1.5fr)_minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1.1fr)_7rem_2.25rem] xl:gap-x-4";

export function LedgerHeadings() {
  return (
    <div
      data-ledger-headings=""
      className={cn(
        "hidden text-small font-semibold text-ink-2 xl:grid",
        columns,
      )}
    >
      <span className="col-span-2">Merchant</span>
      <span>Category</span>
      <span>Account</span>
      <span>Status</span>
      <span className="text-right">Amount</span>
    </div>
  );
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
   * Given, the row falls into the ledger's columns on a wide screen, with this
   * control as its category; null says the category in words there.
   */
  filing?: ReactNode;
}) {
  const marks = tags(txn);
  const quiet = txn.excluded;
  const way = txn.pending
    ? txn.amountCents > 0
      ? "Credit"
      : "Charge"
    : flowWord(txn.amountCents, txn.transfer);
  const wide = filing !== undefined;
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
        className={cn(
          "row-span-2",
          quiet && "grayscale",
          wide && "xl:row-span-1 xl:size-7 xl:text-small",
        )}
      />
      <span
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1",
          wide && "xl:contents",
        )}
      >
        <span
          title={txn.merchant}
          className={cn(
            // A phone gives a long name a second line before cutting it.
            "line-clamp-2 min-w-0 font-medium break-words sm:line-clamp-1",
            quiet && "text-ink-3",
          )}
        >
          {txn.merchant}
        </span>

        {marks.length > 0 && (
          <span
            className={cn(
              "flex min-w-0 flex-wrap items-center gap-1",
              wide && "xl:col-start-5 xl:row-start-1",
            )}
          >
            {marks.map((mark, index) => (
              <span key={index} className={cn(index > 0 && "max-sm:sr-only")}>
                {mark}
              </span>
            ))}
          </span>
        )}
      </span>
      <span
        className={cn(
          "flex flex-col items-end",
          wide && "xl:col-start-6 xl:row-start-1",
        )}
      >
        <MoneyAmount
          cents={txn.amountCents}
          kind="flow"
          size="row"
          neutral={txn.pending || txn.transfer || quiet}
          transfer={txn.transfer}
          className={cn(
            txn.transfer && "text-ink-2",
            quiet && "font-medium text-ink-3",
            txn.pending && "font-medium text-ink-2",
          )}
        />
        {wide && (
          <span
            aria-hidden="true"
            className="hidden text-micro text-ink-3 xl:block"
          >
            {way}
          </span>
        )}
      </span>
      <span
        className={cn(
          // A phone gives a second line before cutting an account's name.
          "col-start-2 line-clamp-2 min-w-0 text-small text-ink-3 sm:line-clamp-1",
          wide && "xl:col-span-1 xl:col-start-4 xl:row-start-1",
        )}
      >
        {date && `${date} · `}
        {txn.about && `“${txn.about}” · `}
        <span className={cn(wide && "xl:hidden")}>
          {subtitle(txn)}
          {" · "}
        </span>
        {txn.account}
        {txn.tags?.map((tag) => ` · #${tag}`)}
      </span>
      {filing === null && (
        <span className="hidden min-w-0 truncate text-small text-ink-2 xl:col-start-3 xl:row-start-1 xl:block">
          {subtitle(txn)}
        </span>
      )}
      <span
        aria-hidden="true"
        className={cn("text-right text-small text-ink-3", wide && "xl:hidden")}
      >
        {way}
      </span>
    </>
  );
  const layout = cn(
    "grid min-h-15 min-w-0 flex-1 grid-cols-[2.25rem_minmax(0,1fr)_auto] content-center items-center gap-x-3 py-2 text-left",
    wide &&
      "xl:col-span-6 xl:col-start-1 xl:row-start-1 xl:min-h-13 xl:grid-cols-subgrid xl:grid-rows-[minmax(2.75rem,auto)] xl:gap-x-4 xl:py-1",
  );
  return (
    <div
      data-row
      data-txn={txn.id}
      data-selected={selected || undefined}
      className={cn(
        "relative flex items-center gap-2 px-4 transition-colors duration-(--dur-fast) md:px-3",
        wide && cn("xl:grid", columns),
        "data-selected:bg-accent-wash data-selected:before:absolute data-selected:before:inset-y-0 data-selected:before:left-0 data-selected:before:w-[3px] data-selected:before:bg-accent",
        onSelect && "not-data-selected:hover:bg-hover",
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
        <div className="pointer-events-none hidden min-w-0 items-center *:pointer-events-auto xl:col-start-3 xl:row-start-1 xl:-ml-1.5 xl:flex">
          {filing}
        </div>
      )}
      {action && (
        <div
          className={cn(
            "flex shrink-0 justify-end",
            wide && "xl:col-start-7 xl:row-start-1",
          )}
        >
          {action}
        </div>
      )}
    </div>
  );
}

/** Same height and columns as a row, so nothing moves when data arrives. */
export function TransactionRowSkeleton() {
  return (
    <div className="flex min-h-15 items-center gap-3 px-4 py-2 md:px-3 xl:min-h-13">
      <Skeleton className="size-9 rounded-control xl:size-7" />
      <span className="flex-1">
        <span className="flex h-6 items-center justify-between">
          <Skeleton className="h-3.5 w-2/5" />
          <Skeleton className="h-3.5 w-16" />
        </span>
        <span className="mt-0.5 flex h-5 items-center xl:hidden">
          <Skeleton className="h-3 w-1/4" />
        </span>
      </span>
    </div>
  );
}
