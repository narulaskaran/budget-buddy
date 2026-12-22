// A bill's page: what it costs, what it has charged, and the changes you can
// make to it.
import { ApiError } from "@budget-buddy/api-client";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useState } from "react";
import { CategoryChip } from "@/components/category";
import { MoneyAmount } from "@/components/money-amount";
import { Tag } from "@/components/tag";
import { Button } from "@/components/ui/button";
import { MoneyField, Select, TextField } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api, unwrap } from "@/lib/api";
import { dueIn, fullDate, shortDate } from "@/lib/date";
import { formatMoney } from "@/lib/money";
import { useCategories, useStatus, type CatalogCategory } from "@/lib/queries";
import {
  billKeys,
  drop,
  intervalOptions,
  intervals,
  stopBill,
  dismissBill,
  useDecide,
  useWrite,
  type Bill,
  type Detail,
  type Interval,
  type Suggested,
} from "./data";
import { Sheet, useClose } from "./sheet";

export default function BillDetail() {
  const id = useParams({ strict: false }).id!;
  const status = useStatus();
  const today = status.data?.today;
  const categories = useCategories();
  const bill = useQuery({
    queryKey: billKeys.one(id),
    retry: 1,
    queryFn: () =>
      unwrap(api.GET("/api/v1/recurrings/{id}", { params: { path: { id } } })),
  });
  // A suggestion's charges are not filed against it yet.
  const suggestions = useQuery({
    queryKey: billKeys.suggestions,
    enabled: bill.data?.decision === "suggested",
    queryFn: async () =>
      (await unwrap(api.GET("/api/v1/recurrings/suggestions"))).items,
  });
  const b = bill.data;
  if (!b || !today || !categories.data) {
    const missing =
      bill.isError &&
      bill.error instanceof ApiError &&
      bill.error.status === 404;
    const failed =
      (bill.isError && !b) ||
      (status.isError && !today) ||
      (categories.isError && !categories.data);
    return (
      <Sheet title="Bill">
        {missing ? (
          <p role="alert">That bill isn’t here any more.</p>
        ) : failed ? (
          <ErrorState
            title="Couldn’t load this bill"
            onRetry={() => {
              if (bill.isError) void bill.refetch();
              if (status.isError) void status.refetch();
              if (categories.isError) void categories.refetch();
            }}
          >
            Your data is safe. Check your connection and try again.
          </ErrorState>
        ) : (
          <div role="status" aria-label="Loading" className="grid gap-4">
            <Skeleton className="h-10 w-40" />
            <Skeleton className="h-6 w-28" />
            <Skeleton className="h-40" />
            <Skeleton className="h-64" />
          </div>
        )}
      </Sheet>
    );
  }
  const suggested = suggestions.data?.find((s) => s.id === id);
  return (
    <Sheet
      title={b.name}
      description={b.interval ? intervals[b.interval] : undefined}
    >
      <Body
        bill={b}
        suggested={suggested}
        today={today}
        categories={categories.data.categories}
      />
    </Sheet>
  );
}

function Body({
  bill: b,
  suggested,
  today,
  categories,
}: {
  bill: Detail;
  suggested?: Suggested;
  today: string;
  categories: CatalogCategory[];
}) {
  const write = useWrite();
  const decide = useDecide();
  const close = useClose();
  const amount = b.amountCents ?? 0;
  const income = amount > 0;
  const categoryId =
    b.categoryId ?? suggested?.chargeCategoryId ?? b.chargeCategoryId;
  const category = categories.find((c) => c.id === categoryId) ?? null;
  const live = b.decision === "confirmed" && !b.stopped;
  const next = live
    ? b.occurrences.find(
        (o) =>
          !o.credit === !income &&
          (o.status === "expected" || o.status === "overdue"),
      )
    : undefined;
  const charges = suggested?.charges ?? b.charges;
  const change = b.priceChange;
  const yearly = b.yearlyCostCents ?? b.yearlyIncomeCents;
  const size = (cents: number) => formatMoney(Math.abs(cents), "balance");

  return (
    <div className="grid min-w-0 gap-6">
      <div className="grid justify-items-start gap-2">
        <p data-figure="amount">
          {b.varying && <span className="mr-2 text-ink-2">About</span>}
          <MoneyAmount cents={amount} kind="flow" size="large" />
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <CategoryChip category={category} />
          {b.stopped && <Tag>Stopped</Tag>}
          {b.ended && <Tag tone="warn">Probably ended</Tag>}
          {b.decision === "suggested" && <Tag tone="accent">Suggestion</Tag>}
          {b.decision === "dismissed" && <Tag>Dismissed</Tag>}
        </div>
        {yearly !== null && b.decision === "confirmed" && !b.stopped && (
          <p data-figure="bill-yearly" className="text-small text-ink-2">
            <MoneyAmount cents={Math.abs(yearly)} /> a year
            {b.expectedCreditCents ? ", after the roommate’s share" : ""}
          </p>
        )}
      </div>

      {change && (
        <p
          data-figure="price-change"
          className="rounded-control bg-warn-wash px-3 py-2 text-small text-ink"
        >
          The price went{" "}
          {Math.abs(change.newAmountCents) > Math.abs(change.oldAmountCents)
            ? "up"
            : "down"}{" "}
          from{" "}
          <strong className="tabular">{size(change.oldAmountCents)}</strong> to{" "}
          <strong className="tabular">{size(change.newAmountCents)}</strong> on{" "}
          <span className="whitespace-nowrap">{fullDate(change.date)}</span>.
        </p>
      )}

      {b.decision === "suggested" && !b.stopped && (
        <div className="grid gap-2">
          {suggested && (
            <p className="text-small text-ink-2">{suggested.reason}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              onClick={() => decide(b.id, b.name, true)}
            >
              Confirm
            </Button>
            <Button
              onClick={() => {
                decide(b.id, b.name, false);
                close();
              }}
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {next && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>
            <span className="block text-small text-ink-2">
              {next.status === "overdue" ? "Overdue since" : "Next"}
            </span>
            <span className="font-semibold">
              {fullDate(next.dueDate)}
              {next.status !== "overdue" && `, ${dueIn(next.dueDate, today)}`}
            </span>
          </p>
          <Button
            size="sm"
            aria-label={`Skip this one, ${shortDate(next.dueDate)}`}
            onClick={() =>
              write({
                title: `Skipped ${shortDate(next.dueDate)}`,
                now: (client) => skip(client, b.id, next.id),
                run: () =>
                  unwrap(
                    api.POST("/api/v1/recurring-occurrences/{id}/skip", {
                      params: { path: { id: next.id } },
                    }),
                  ),
              })
            }
          >
            Skip this one
          </Button>
        </div>
      )}

      <Charges
        charges={charges}
        skipped={b.occurrences
          .filter((o) => o.status === "skipped")
          .map((o) => o.dueDate)}
      />

      {!b.stopped && b.decision !== "dismissed" && (
        <>
          <Edit
            key={JSON.stringify([
              b.name,
              categoryId,
              b.amountCents,
              b.interval,
              b.nextDate,
              b.expectedCreditCents,
            ])}
            bill={b}
            categoryId={categoryId}
            categories={categories}
          />
          <div className="grid gap-3 border-t border-line pt-4">
            <div className="flex flex-wrap gap-2">
              {b.decision === "confirmed" && (
                <Button
                  size="sm"
                  onClick={() => {
                    write({
                      title: `${b.name} stopped`,
                      now: (client) => drop(client, b.id),
                      run: () => stopBill(b.id),
                    });
                    close();
                  }}
                >
                  Stop
                </Button>
              )}
              {b.decision === "confirmed" && (
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={() => {
                    write({
                      title: `${b.name} dismissed`,
                      now: (client) => drop(client, b.id),
                      run: () => dismissBill(b.id),
                    });
                    close();
                  }}
                >
                  Dismiss
                </Button>
              )}
            </div>
            {b.decision === "confirmed" && (
              <p className="text-small text-ink-3">
                Stop when you’ve cancelled it; what you paid stays. Dismiss if
                it was never a bill.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function skip(client: QueryClient, billId: string, occurrenceId: string) {
  client.setQueryData<Detail>(
    billKeys.one(billId),
    (old) =>
      old && {
        ...old,
        occurrences: old.occurrences.map((o) =>
          o.id === occurrenceId ? { ...o, status: "skipped" } : o,
        ),
      },
  );
}

const SHOWN = 6;

/** Newest first, each with a bar, so a rise shows without a chart to read. */
function Charges({
  charges,
  skipped,
}: {
  charges: { transactionId: string; date: string; amountCents: number }[];
  skipped: string[];
}) {
  const [all, setAll] = useState(false);
  const largest = Math.max(1, ...charges.map((c) => Math.abs(c.amountCents)));
  const newest = [...charges].reverse();
  return (
    <section aria-label="Charges">
      <h3 className="mb-2 text-heading">Charges</h3>
      {newest.length === 0 && (
        <p className="text-small text-ink-3">
          Nothing has charged this yet. It will show here when it does.
        </p>
      )}
      <ul className="divide-y divide-line">
        {(all ? newest : newest.slice(0, SHOWN)).map((c, i) => {
          const before = newest[i + 1];
          const rose =
            before && before.amountCents !== c.amountCents
              ? Math.abs(c.amountCents) > Math.abs(before.amountCents)
              : undefined;
          return (
            <li key={c.transactionId} data-charge="" className="py-2">
              <div className="flex items-baseline gap-3">
                <span className="tabular flex-1 text-small text-ink-2">
                  {fullDate(c.date)}
                </span>
                {rose !== undefined && (
                  <Tag tone="warn">{rose ? "Went up" : "Went down"}</Tag>
                )}
                <MoneyAmount cents={c.amountCents} kind="flow" size="row" />
              </div>
              <span
                aria-hidden="true"
                data-mark="track"
                className="mt-1 block h-1 rounded-full bg-sunken"
              >
                <span
                  data-mark="fill"
                  className="block h-full rounded-full bg-chart-1"
                  style={{
                    width: `${(Math.abs(c.amountCents) / largest) * 100}%`,
                  }}
                />
              </span>
            </li>
          );
        })}
      </ul>
      {newest.length > SHOWN && (
        <Button
          variant="quiet"
          size="sm"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `Show all ${newest.length}`}
        </Button>
      )}
      {skipped.length > 0 && (
        <p className="mt-2 text-small text-ink-3">
          Skipped: {skipped.map(shortDate).join(", ")}
        </p>
      )}
    </section>
  );
}

function Edit({
  bill: b,
  categoryId,
  categories,
}: {
  bill: Detail;
  categoryId: string | null;
  categories: CatalogCategory[];
}) {
  const write = useWrite();
  const amount = b.amountCents ?? 0;
  const [name, setName] = useState(b.name);
  const [category, setCategory] = useState(categoryId ?? "");
  const [size, setSize] = useState<number | null>(Math.abs(amount));
  const [interval, setInterval] = useState<Interval>(b.interval ?? "monthly");
  const [date, setDate] = useState(b.nextDate ?? "");
  const [share, setShare] = useState<number | null>(b.expectedCreditCents ?? 0);
  const [shareBad, setShareBad] = useState(false);
  const tooBig = !!share && !!size && share > size;
  const body = {
    ...(name.trim() !== b.name && { name: name.trim() }),
    ...(category !== (categoryId ?? "") && { categoryId: category || null }),
    ...(size !== null &&
      size !== Math.abs(amount) && {
        amountCents: amount > 0 ? size : -size,
      }),
    ...(interval !== b.interval && { interval }),
    ...(date && date !== (b.nextDate ?? "") && { nextDate: date }),
    ...(share !== null &&
      share !== (b.expectedCreditCents ?? 0) && {
        expectedCreditCents: share || null,
      }),
  };
  const ok =
    !!name.trim() &&
    !!size &&
    !tooBig &&
    !shareBad &&
    Object.keys(body).length > 0;
  return (
    <form
      className="grid gap-4 border-t border-line pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        write({
          title: `${name.trim()} saved`,
          now: (client) => {
            const patch = <T extends Bill>(old: T): T =>
              old.id === b.id ? { ...old, ...body } : old;
            client.setQueryData<Detail>(
              billKeys.one(b.id),
              (old) => old && patch(old),
            );
            client.setQueryData<Bill[]>(billKeys.list, (old) =>
              old?.map(patch),
            );
            client.setQueryData<Suggested[]>(billKeys.suggestions, (old) =>
              old?.map(patch),
            );
          },
          run: () =>
            unwrap(
              api.PATCH("/api/v1/recurrings/{id}", {
                params: { path: { id: b.id } },
                body,
              }),
            ),
        });
      }}
    >
      <h3 className="text-heading">Change it</h3>
      <TextField
        label="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Select
        label="Category"
        options={[
          { value: "", label: "Uncategorised" },
          ...categories.map((c) => ({
            value: c.id,
            label: `${c.emoji} ${c.name}`,
          })),
        ]}
        value={category}
        onChange={setCategory}
      />
      <MoneyField
        label="Amount"
        defaultCents={Math.abs(amount)}
        onCents={setSize}
      />
      <Select
        label="How often"
        options={intervalOptions}
        value={interval}
        onChange={setInterval}
      />
      <TextField
        type="date"
        label="Next date"
        value={date}
        onChange={(e) => setDate(e.target.value)}
      />
      {amount < 0 && (
        <>
          <MoneyField
            label="Roommate’s expected share"
            hint="Money paid back to you each time."
            defaultCents={b.expectedCreditCents ?? undefined}
            onCents={(cents, bad) => {
              setShare(cents ?? 0);
              setShareBad(bad);
            }}
          />
          {tooBig && (
            <p role="alert" className="text-small text-over">
              The share can’t be more than the bill.
            </p>
          )}
        </>
      )}
      <Button type="submit" variant="primary" disabled={!ok}>
        Save
      </Button>
    </form>
  );
}
