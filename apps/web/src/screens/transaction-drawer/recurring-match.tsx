import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { api, unwrap } from "@/lib/api";
import { monthOf, addMonths } from "@/lib/months";
import { fullDate, monthAndYear } from "@/lib/date";
import { formatMoney } from "@/lib/money";
import type { Txn } from "@/types";
import { billKeys, useWrite } from "../recurring/data";

export function RecurringMatch({ txn }: { txn: Txn }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button
        size="sm"
        className="justify-self-start"
        onClick={() => setOpen(true)}
      >
        Match recurring transaction
      </Button>
    );
  return <Picker txn={txn} close={() => setOpen(false)} />;
}

function Picker({ txn, close }: { txn: Txn; close: () => void }) {
  const [month, setMonth] = useState(monthOf(txn.date));
  const write = useWrite();
  const query = useQuery({
    queryKey: [...billKeys.summary, month],
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/recurrings/summary", { params: { query: { month } } }),
      ),
  });
  const choices = query.data
    ? [...query.data.overdue, ...query.data.upcoming]
        .filter(
          (o) =>
            monthOf(o.dueDate) === month &&
            Math.sign(o.amountCents) === Math.sign(txn.amountCents),
        )
        .sort(
          (a, b) =>
            Math.abs(a.amountCents - txn.amountCents) -
            Math.abs(b.amountCents - txn.amountCents),
        )
    : [];
  return (
    <section
      aria-label="Match recurring transaction"
      className="grid gap-2 rounded-lg border border-line p-3 text-small"
    >
      <div className="flex items-center justify-between">
        <strong>Match recurring transaction</strong>
        <Button size="sm" variant="quiet" onClick={close}>
          Cancel
        </Button>
      </div>
      <div className="flex items-center justify-between">
        <Button
          size="sm"
          aria-label="Previous due month"
          onClick={() => setMonth(addMonths(month, -1))}
        >
          ←
        </Button>
        {monthAndYear(month)}
        <Button
          size="sm"
          aria-label="Next due month"
          onClick={() => setMonth(addMonths(month, 1))}
        >
          →
        </Button>
      </div>
      {query.isError ? (
        <Button onClick={() => void query.refetch()}>
          Retry loading recurring transactions
        </Button>
      ) : query.isPending ? (
        <span>Loading…</span>
      ) : choices.length === 0 ? (
        <span>
          No outstanding {txn.amountCents > 0 ? "deposits" : "bills"} this
          month.
        </span>
      ) : (
        choices.map((o) => (
          <div
            key={o.id}
            className="flex items-center justify-between gap-2 border-t border-line pt-2"
          >
            <div className="min-w-0 break-words">
              <strong>{o.name}</strong>
              {o.credit && !o.income && <div>Roommate’s share</div>}
              <div className="text-ink-2">
                {fullDate(o.dueDate)} · {formatMoney(o.amountCents, "flow")}
              </div>
            </div>
            <Button
              size="sm"
              onClick={() =>
                write({
                  title: `${o.name} matched`,
                  run: () =>
                    unwrap(
                      api.POST("/api/v1/recurring-occurrences/{id}/match", {
                        params: { path: { id: o.id } },
                        body: { transactionId: txn.id },
                      }),
                    ),
                  done: close,
                })
              }
            >
              Match
            </Button>
          </div>
        ))
      )}
    </section>
  );
}
