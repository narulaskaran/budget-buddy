import { useId, type ReactNode } from "react";
import { longDate, relativeDay, shortDate } from "@/lib/date";
import type { Txn } from "@/types";
import { TransactionRow } from "./transaction-row.tsx";
import { Panel } from "./ui/panel.tsx";

/** "Today · Mar 10", "Sunday, March 8". */
function dayName(date: string, today: string): string {
  const near = relativeDay(date, today);
  return near === "Today" || near === "Yesterday"
    ? `${near} · ${shortDate(date)}`
    : longDate(date);
}

/**
 * The ledger: a heading for each day over a panel of its rows. Days appear in
 * the order their first transaction is given, so pass newest first. Every row
 * is rendered; long histories are paged or virtualised by the screen.
 */
export function TransactionList({
  txns,
  today,
  selectedId,
  action,
  onSelect,
  headingLevel = 2,
  empty = null,
}: {
  txns: Txn[];
  today: string;
  selectedId?: string;
  action?: (txn: Txn) => ReactNode;
  onSelect?: (txn: Txn) => void;
  headingLevel?: 2 | 3;
  /** Shown in place of the list when there is nothing in it. */
  empty?: ReactNode;
}) {
  const id = useId();
  const Heading = headingLevel === 2 ? "h2" : "h3";
  if (txns.length === 0) return empty;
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
