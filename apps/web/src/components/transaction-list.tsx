import {
  defaultRangeExtractor,
  useWindowVirtualizer,
  type VirtualItem,
} from "@tanstack/react-virtual";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { longDate, relativeDay, shortDate } from "@/lib/date";
import { cameBack } from "@/lib/history";
import { usePhone } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import type { Txn } from "@/types";
import { TransactionRow } from "./transaction-row.tsx";

/** "Today · Mar 10", "Sunday, March 8". */
function dayName(date: string, today: string): string {
  const near = relativeDay(date, today);
  if (near === "Today" || near === "Yesterday")
    return `${near} · ${shortDate(date)}`;
  // A history reaches back years, so a day outside this one says which.
  return date.slice(0, 4) === today.slice(0, 4)
    ? longDate(date)
    : `${longDate(date)}, ${date.slice(0, 4)}`;
}

interface ListProps {
  txns: Txn[];
  today: string;
  selectedId?: string;
  /** Just answered: it fades before the list closes over it. */
  leavingId?: string;
  action?: (txn: Txn) => ReactNode;
  /** The category as a control, in the columns of a wide screen. */
  filing?: (txn: Txn) => ReactNode;
  onSelect?: (txn: Txn) => void;
  headingLevel?: 2 | 3;
  /** Shown in place of the list when there is nothing in it. */
  empty?: ReactNode;
}

/**
 * Draws only the rows in view, against the window's scroll. For a history too
 * long to put on the page at once.
 */
export interface Virtual {
  /** Names this list, so going back to it returns to the same place. */
  restoreKey: string;
  more?: boolean;
  /** Called while the last rows are still some way off. */
  onEnd?: () => void;
  /** Room kept clear of the top and bottom when scrolling to the selection. */
  clear?: { top: number; bottom: number };
}

/**
 * The ledger: one run of rows, with a band to head each day. Days appear in
 * the order their first transaction is given, so pass newest first. Every row
 * is rendered unless `virtual` is given.
 */
export function TransactionList({
  virtual,
  ...props
}: ListProps & { virtual?: Virtual }) {
  const id = useId();
  const {
    txns,
    today,
    selectedId,
    action,
    filing,
    onSelect,
    empty = null,
  } = props;
  const Heading = props.headingLevel === 3 ? "h3" : "h2";
  if (txns.length === 0) return empty;
  if (virtual)
    return <Ledger key={virtual.restoreKey} {...props} virtual={virtual} />;
  const days = new Map<string, Txn[]>();
  for (const txn of txns) {
    const day = days.get(txn.date);
    if (day) day.push(txn);
    else days.set(txn.date, [txn]);
  }
  return (
    <div className="-mx-4 flex flex-col md:-mx-3">
      {[...days].map(([date, rows]) => (
        <section key={date} aria-labelledby={`${id}${date}`}>
          {/* Stays in view while its own rows scroll past. */}
          <Heading
            id={`${id}${date}`}
            className="sticky top-0 z-10 bg-rail px-4 py-1.5 text-small font-semibold text-ink-2 md:rounded-tag md:px-3"
          >
            {dayName(date, today)}
          </Heading>
          <ul className="divide-y divide-line">
            {rows.map((txn) => (
              <li key={txn.id}>
                <TransactionRow
                  txn={txn}
                  onSelect={onSelect}
                  selected={txn.id === selectedId}
                  action={action?.(txn)}
                  filing={filing && (filing(txn) || null)}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

type Item =
  | { key: string; date: string; txn?: undefined; pending?: boolean }
  | { key: string; date: string; txn: Txn; first: boolean; last: boolean };

function items(txns: Txn[]): Item[] {
  const list: Item[] = [];
  txns.forEach((txn, i) => {
    const previous = txns[i - 1];
    const first = txn.pending
      ? !previous?.pending
      : previous?.pending || previous?.date !== txn.date;
    if (first)
      list.push({
        key: txn.pending ? "pending" : `day ${txn.date}`,
        date: txn.date,
        pending: txn.pending,
      });
    list.push({
      key: txn.id,
      date: txn.date,
      txn,
      first,
      last: txns[i + 1]?.date !== txn.date,
    });
  });
  return list;
}

/** Where each list was left, for coming back to it. */
const places = new Map<
  string,
  { offset: number; sizes: VirtualItem[]; focused?: string }
>();

function Ledger({
  txns,
  today,
  selectedId,
  leavingId,
  action,
  filing,
  onSelect,
  headingLevel,
  virtual,
}: ListProps & { virtual: Virtual }) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  const list = items(txns);
  const pending = txns.findIndex((t) => !t.pending);
  const pendingCount = pending < 0 ? txns.length : pending;
  const phone = usePhone();
  const box = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const [saved] = useState(() =>
    cameBack() ? places.get(virtual.restoreKey) : undefined,
  );
  const focused = useRef(saved?.focused);
  const sticky = useRef(0);
  const virtualizer = useWindowVirtualizer({
    count: list.length,
    estimateSize: (i) => (list[i]!.txn ? (phone ? 61 : 53) : 32),
    getItemKey: (i) => list[i]!.key,
    overscan: 8,
    scrollMargin: margin,
    scrollPaddingStart: (virtual.clear?.top ?? 0) + 32,
    scrollPaddingEnd: virtual.clear?.bottom ?? 0,
    initialMeasurementsCache: saved?.sizes,
    // The heading of the day at the top is always drawn, to stay in view.
    rangeExtractor: (range) => {
      let at = range.startIndex;
      while (at > 0 && list[at]!.txn) at--;
      sticky.current = at;
      return [...new Set([at, ...defaultRangeExtractor(range)])];
    },
    onChange: (self) => {
      if (self.isScrolling) remember(self.scrollOffset ?? 0);
    },
  });
  function remember(offset: number) {
    places.set(virtual.restoreKey, {
      offset,
      sizes: virtualizer.takeSnapshot(),
      focused: focused.current,
    });
  }
  // Whatever sits above the list may grow or shrink.
  useLayoutEffect(() => {
    const top = Math.round(
      box.current!.getBoundingClientRect().top + window.scrollY,
    );
    if (top !== margin) setMargin(top);
  });
  useEffect(() => {
    if (!saved) return;
    let frame = requestAnimationFrame(() => {
      // After the shell has put the new page at the top.
      frame = requestAnimationFrame(() => {
        window.scrollTo(0, saved.offset);
        if (saved.focused)
          frame = requestAnimationFrame(() =>
            box.current
              ?.querySelector<HTMLElement>(
                `[data-txn="${saved.focused}"] button`,
              )
              ?.focus({ preventScroll: true }),
          );
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [saved]);
  // Keep the selected row in view as the keys move it.
  const at = selectedId ? list.findIndex((i) => i.key === selectedId) : -1;
  const previous = useRef(selectedId);
  useEffect(() => {
    if (previous.current !== selectedId && at >= 0)
      virtualizer.scrollToIndex(at, { align: "auto" });
    previous.current = selectedId;
  }, [selectedId, at, virtualizer]);
  const shown = virtualizer.getVirtualItems();
  const last = shown.at(-1)?.index ?? 0;
  const { onEnd } = virtual;
  useEffect(() => {
    if (last >= list.length - 40) onEnd?.();
  }, [last, list.length, onEnd]);
  return (
    <div
      ref={box}
      role="list"
      className="relative -mx-4 md:-mx-3"
      style={{ height: virtualizer.getTotalSize() }}
      onFocus={(event) => {
        const row = (event.target as HTMLElement).closest<HTMLElement>(
          "[data-txn]",
        );
        if (!row) return;
        focused.current = row.dataset.txn;
        remember(window.scrollY);
      }}
    >
      {shown.map((v) => {
        const item = list[v.index]!;
        const stuck = v.index === sticky.current;
        return (
          <div
            key={v.key}
            role="listitem"
            data-index={v.index}
            ref={virtualizer.measureElement}
            className={cn(
              "w-full",
              stuck ? "sticky top-0 z-10" : "absolute top-0 left-0",
            )}
            style={
              stuck
                ? undefined
                : { transform: `translateY(${v.start - margin}px)` }
            }
          >
            {item.txn ? (
              <div
                className={cn(
                  "transition-opacity duration-(--dur-base) ease-(--ease)",
                  !item.first && "border-t border-line",
                  item.txn.id === leavingId && "opacity-0",
                )}
              >
                <TransactionRow
                  txn={item.txn}
                  date={item.txn.pending ? shortDate(item.txn.date) : undefined}
                  onSelect={onSelect}
                  selected={item.txn.id === selectedId}
                  action={action?.(item.txn)}
                  filing={filing && (filing(item.txn) || null)}
                />
              </div>
            ) : (
              <Heading className="bg-rail px-4 py-1.5 text-small font-semibold text-ink-2 md:rounded-tag md:px-3">
                {item.pending ? (
                  <span className="flex justify-between gap-2">
                    <span className="text-ink">
                      Pending · {pendingCount}
                      {pending < 0 && virtual.more ? "+" : ""}
                    </span>
                    <span className="font-normal">Not included in totals</span>
                  </span>
                ) : (
                  <>
                    {pendingCount > 0 && "Posted · "}
                    {dayName(item.date, today)}
                  </>
                )}
              </Heading>
            )}
          </div>
        );
      })}
    </div>
  );
}
