import {
  Link,
  Outlet,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { buttonClass } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { useChanges } from "@/lib/changes";
import { daysBetween, shortDate } from "@/lib/date";
import { useAccounts } from "@/lib/queries";
import { RecurringArt } from "@/shell/art";
import {
  intervals,
  useDecide,
  useRecurringData,
  useScheduledActions,
  type Bill,
  type Due,
  type ScheduledCharge,
} from "./data";
import type { Scheduled } from "./scheduled";
import { Recurring, type Quiet, type Row, type Show } from "./view";

/** A price change older than this is history, not news. */
const RECENT_DAYS = 90;

export function readShow(value: unknown): Show {
  return value === "due" || value === "paid" ? value : "all";
}

export default function RecurringScreen() {
  const data = useRecurringData();
  const accounts = useAccounts();
  const search = useSearch({ strict: false });
  const show = readShow(search.show);
  const navigate = useNavigate();
  const changes = useChanges();
  const decide = useDecide();
  const scheduled = useScheduledActions();
  const { id } = useParams({ strict: false });

  // Closing a bill puts the keys back on the row it was opened from.
  const opened = useRef<string>(undefined);
  useEffect(() => {
    const was = opened.current;
    opened.current = id;
    if (!was || id) return;
    const frame = requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[data-row][data-bill="${was}"]`)
        ?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [id]);

  const bills = new Map(data.list?.map((b) => [b.id, b]));
  const category = (categoryId: string | null | undefined) =>
    data.categories?.byId.get(categoryId ?? "") ?? null;
  const categoryOf = (b: Bill | undefined) =>
    category(b?.categoryId ?? b?.chargeCategoryId);
  const today = data.today ?? "2000-01-01";

  const rows = data.summary
    ? [...data.summary.paid, ...data.summary.overdue, ...data.summary.upcoming]
        .map((d) => row(d, bills.get(d.recurringId), categoryOf, today))
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) || a.name.localeCompare(b.name),
        )
    : [];
  const onTimeline = new Set(rows.map((r) => r.billId));
  const confirmed = (data.list ?? []).filter(
    (b) => b.decision === "confirmed" && b.amountCents !== null,
  );
  const quiet = (b: Bill, detail: string): Quiet => ({
    id: b.id,
    name: b.name,
    category: categoryOf(b),
    cents: b.amountCents!,
    detail: [b.interval && intervals[b.interval], detail]
      .filter(Boolean)
      .join(" · "),
  });

  const charges = (data.summary?.scheduled ?? []).flatMap((c) =>
    c.state === "cancelled" ? [] : [scheduledRow(c, category)],
  );
  const nothing =
    data.ready &&
    !confirmed.length &&
    !data.suggestions?.length &&
    !charges.length;
  return (
    <>
      <Recurring
        status={
          data.failed
            ? "failed"
            : !data.ready || (nothing && accounts.isPending)
              ? "loading"
              : nothing
                ? "empty"
                : "ready"
        }
        retry={data.retry}
        unconnected={
          nothing && accounts.data?.length === 0 ? <Unconnected /> : undefined
        }
        month={data.summary?.month ?? today.slice(0, 7)}
        today={today}
        stillToCome={data.summary?.stillToComeCents ?? 0}
        yearly={data.summary?.yearly.totalCents ?? 0}
        rows={rows}
        quiet={confirmed
          .filter((b) => !b.ended && !onTimeline.has(b.id))
          .map((b) =>
            quiet(b, b.nextDate ? `next ${shortDate(b.nextDate)}` : ""),
          )}
        ended={confirmed
          .filter((b) => b.ended)
          .map((b) => quiet(b, "probably ended"))}
        suggestions={(data.suggestions ?? []).map((s) => ({
          id: s.id,
          name: s.name,
          category: categoryOf(s),
          cents: s.amountCents ?? 0,
          reason: s.reason,
          charges: s.charges.map((c) => ({
            date: c.date,
            cents: c.amountCents,
          })),
        }))}
        scheduled={charges}
        onSchedule={() =>
          void navigate({
            to: "/recurring/schedule",
            search: show === "all" ? {} : { show },
            resetScroll: false,
          })
        }
        onTakeBack={(chargeId) => {
          const c = charges.find((x) => x.id === chargeId);
          if (c) scheduled.takeBack(c);
        }}
        onMatch={(chargeId, transactionId) => {
          const c = charges.find((x) => x.id === chargeId);
          if (c) scheduled.match(c, transactionId);
        }}
        show={show}
        onShow={(next) =>
          void navigate({
            to: "/recurring",
            search: next === "all" ? {} : { show: next },
            replace: true,
            resetScroll: false,
          })
        }
        onOpen={(billId) =>
          void navigate({
            to: "/recurring/$id",
            params: { id: billId },
            search: show === "all" ? {} : { show },
            resetScroll: false,
          })
        }
        onAdd={() =>
          void navigate({
            to: "/recurring/new",
            search: show === "all" ? {} : { show },
            resetScroll: false,
          })
        }
        onDecide={(billId, accept) =>
          decide(
            billId,
            data.suggestions?.find((s) => s.id === billId)?.name ?? "Bill",
            accept,
          )
        }
        onUndo={changes.undo}
      />
      <Outlet />
    </>
  );
}

function scheduledRow(
  c: ScheduledCharge,
  categoryOf: (id: string | null | undefined) => Scheduled["category"],
): Scheduled {
  return {
    id: c.id,
    merchant: c.merchant,
    cents: -c.amountCents,
    date: c.dueDate,
    state: c.state === "cancelled" ? "expected" : c.state,
    category: categoryOf(c.categoryId),
    note: c.note,
    billName: c.billName,
    daysLate: c.daysLate,
    paid: c.matched
      ? { cents: -c.matched.amountCents, date: c.matched.date }
      : null,
    possible: c.possible.map((p) => ({
      transactionId: p.transactionId,
      merchant: p.merchant,
      cents: -p.amountCents,
      date: p.date,
      sameAmount: p.why !== "same-merchant",
    })),
  };
}

function row(
  d: Due,
  bill: Bill | undefined,
  categoryOf: (b: Bill | undefined) => Row["category"],
  today: string,
): Row {
  const change = bill?.priceChange;
  // A share expected back on a bill, not income.
  const share = d.credit && (bill?.amountCents ?? 0) < 0;
  return {
    key: d.id,
    billId: d.recurringId,
    date: d.status === "matched" ? (d.paidDate ?? d.dueDate) : d.dueDate,
    name: bill?.name ?? d.name,
    note: share ? "Roommate’s share" : undefined,
    category: categoryOf(bill),
    cents:
      d.status === "matched" ? (d.paidCents ?? d.amountCents) : d.amountCents,
    state:
      d.status === "matched"
        ? "paid"
        : d.status === "overdue"
          ? "overdue"
          : "due",
    was:
      !share && change && daysBetween(change.date, today) <= RECENT_DAYS
        ? change.oldAmountCents
        : undefined,
  };
}

function Unconnected() {
  return (
    <Panel>
      <EmptyState
        art={<RecurringArt />}
        title="Rent, subscriptions and the rest"
        className="py-10 md:py-16"
        actions={
          <Link
            to="/connections"
            className={buttonClass({ variant: "primary" })}
          >
            Connect a bank
          </Link>
        }
      >
        Repeating payments are spotted in your history, with what’s still due
        this month and any price that has gone up.
      </EmptyState>
    </Panel>
  );
}
