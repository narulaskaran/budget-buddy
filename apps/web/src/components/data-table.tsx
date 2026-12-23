import { useState, type ReactNode } from "react";
import { ArrowDownIcon, ArrowUpIcon, SortIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export interface Column<Row> {
  key: string;
  header: string;
  cell: (row: Row) => ReactNode;
  numeric?: boolean;
  /** Present makes the column sortable. */
  sort?: (row: Row) => number | string;
  /** Hidden on phones; put what matters in the other columns. */
  wide?: boolean;
}

export function DataTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  className,
  open,
}: {
  caption: string;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  className?: string;
  /** In `Rows` rather than a Panel, so flush with the page on both sides. */
  open?: boolean;
}) {
  const [order, setOrder] = useState<{ key: string; down: boolean }>();
  const by = columns.find((column) => column.key === order?.key)?.sort;
  const sorted = by
    ? [...rows].sort((a, b) => {
        const [x, y] = [by(a), by(b)];
        const result =
          typeof x === "number" && typeof y === "number"
            ? x - y
            : String(x).localeCompare(String(y));
        return order!.down ? -result : result;
      })
    : rows;
  const edge = open
    ? "first:pl-0 last:pr-0"
    : "first:pl-4 last:pr-4 md:first:pl-5 md:last:pr-5";
  // On a phone the last column shown needs the edge's padding.
  const lastOnPhone = columns.findLast((column) => !column.wide)?.key;
  return (
    <div className={cn("overflow-x-auto", className)}>
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line-strong">
            {columns.map((column) => {
              const active = order?.key === column.key;
              const Arrow = !active
                ? SortIcon
                : order.down
                  ? ArrowDownIcon
                  : ArrowUpIcon;
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={
                    active
                      ? order.down
                        ? "descending"
                        : "ascending"
                      : undefined
                  }
                  className={cn(
                    "px-2 py-1 text-small font-medium text-ink-3",
                    edge,
                    // 28px between number columns, so figures never read as one.
                    column.numeric && "pl-5 text-right",
                    column.wide && "max-sm:hidden",
                    column.key === lastOnPhone &&
                      (open ? "max-sm:pr-0" : "max-sm:pr-4"),
                  )}
                >
                  {column.sort ? (
                    <button
                      type="button"
                      className={cn(
                        "inline-flex min-h-11 items-center gap-1 rounded-tag hover:text-ink md:min-h-8",
                        active && "text-ink",
                        column.numeric && "flex-row-reverse",
                      )}
                      onClick={() =>
                        setOrder({
                          key: column.key,
                          down: active ? !order.down : !!column.numeric,
                        })
                      }
                    >
                      {column.header}
                      <Arrow width="14" height="14" />
                    </button>
                  ) : (
                    <span className="inline-flex min-h-11 items-center md:min-h-8">
                      {column.header}
                    </span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr
              key={rowKey(row)}
              className="border-b border-line last:border-0 hover:bg-hover"
            >
              {columns.map((column, index) => {
                const Cell = index === 0 ? "th" : "td";
                return (
                  <Cell
                    key={column.key}
                    scope={index === 0 ? "row" : undefined}
                    className={cn(
                      "h-13 px-2 py-2 font-normal",
                      edge,
                      column.numeric &&
                        "tabular pl-5 text-right whitespace-nowrap",
                      index === 0 && "w-full max-w-0",
                      column.wide && "max-sm:hidden",
                      column.key === lastOnPhone &&
                        (open ? "max-sm:pr-0" : "max-sm:pr-4"),
                    )}
                  >
                    {column.cell(row)}
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
