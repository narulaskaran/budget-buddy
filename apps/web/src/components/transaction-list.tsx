import {
  defaultRangeExtractor,
  useWindowVirtualizer,
  type VirtualItem,
} from "@tanstack/react-virtual";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { longDate, relativeDay, shortDate } from "@/lib/date";
import { cameBack } from "@/lib/history";
import { cn } from "@/lib/utils";
import type { Txn } from "@/types";
import { TransactionRow } from "./transaction-row.tsx";
import { Panel } from "./ui/panel.tsx";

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
  action?: (txn: Txn) => ReactNode;
  /** The category as a control, on a wide screen. */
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
  /** Called while the last rows are still some way off. */
  onEnd?: () => void;
  /** Room kept clear of the top and bottom when scrolling to the selection. */
  clear?: { top: number; bottom: number };
}

/**
 * The ledger: a heading for each day over a panel of its rows. Days appear in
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
    <div className="flex flex-col gap-5">
      {[...days].map(([date, rows]) => (
        <section key={date} aria-labelledby={`${id}${date}`}>
          {/* Stays in view while its own rows scroll past. */}
          <Heading
            id={`${id}${date}`}
            className="sticky top-0 z-10 bg-bg px-4 py-1.5 text-small font-semibold text-ink-2 md:px-5"
          >
            {dayName(date, today)}
          </Heading>
          <Panel className="overflow-hidden py-1">
            <ul className="divide-y divide-line">
              {rows.map((txn) => (
                <li key={txn.id}>
                  <TransactionRow
                    txn={txn}
                    onSelect={onSelect}
                    selected={txn.id === selectedId}
                    action={action?.(txn)}
                    filing={filing?.(txn)}
                  />
                </li>
              ))}
            </ul>
          </Panel>
        </section>
      ))}
    </div>
  );
}

type Item =
  | { key: string; date: string; txn?: undefined }
  | { key: string; date: string; txn: Txn; first: boolean; last: boolean };

function items(txns: Txn[]): Item[] {
  const list: Item[] = [];
  txns.forEach((txn, i) => {
    const first = txns[i - 1]?.date !== txn.date;
    if (first) list.push({ key: `day ${txn.date}`, date: txn.date });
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
  action,
  filing,
  onSelect,
  headingLevel,
  virtual,
}: ListProps & { virtual: Virtual }) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  const list = items(txns);
  const box = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const [saved] = useState(() =>
    cameBack() ? places.get(virtual.restoreKey) : undefined,
  );
  const focused = useRef(saved?.focused);
  const sticky = useRef(0);
  const virtualizer = useWindowVirtualizer({
    count: list.length,
    estimateSize: (i) => (list[i]!.txn ? 61 : 36),
    getItemKey: (i) => list[i]!.key,
    overscan: 8,
    scrollMargin: margin,
    scrollPaddingStart: (virtual.clear?.top ?? 0) + 36,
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
      className="relative"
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
              <div className={cn(item.last && "pb-5")}>
                <div
                  className={cn(
                    "overflow-hidden bg-surface",
                    item.first ? "rounded-t-panel pt-1" : "",
                    item.last && "rounded-b-panel pb-1 shadow-panel",
                  )}
                >
                  <div className={cn(!item.first && "border-t border-line")}>
                    <TransactionRow
                      txn={item.txn}
                      onSelect={onSelect}
                      selected={item.txn.id === selectedId}
                      action={action?.(item.txn)}
                      filing={filing?.(item.txn)}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <Heading className="bg-bg px-4 py-1.5 text-small font-semibold text-ink-2 md:px-5">
                {dayName(item.date, today)}
              </Heading>
            )}
          </div>
        );
      })}
    </div>
  );
}
