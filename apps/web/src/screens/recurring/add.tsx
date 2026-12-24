// Add a bill by hand, or from a transaction that has already happened.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { MoneyAmount } from "@/components/money-amount";
import { Button } from "@/components/ui/button";
import { MoneyField, Select, TextField } from "@/components/ui/field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api, keys, unwrap } from "@/lib/api";
import { shortDate } from "@/lib/date";
import { useCategories, useStatus } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { BillCategory } from "./bill-category";
import { intervalOptions, useWrite, type Interval } from "./data";
import { Sheet } from "./sheet";

export default function AddBill() {
  const search = useSearch({ strict: false });
  const transaction = search.transaction;
  const [how, setHow] = useState<"hand" | "transaction">(
    transaction ? "transaction" : "hand",
  );
  const status = useStatus();
  const today = status.data?.today;
  return (
    <Sheet title="Add bill">
      <div className="grid gap-4">
        <SegmentedControl
          label="How to add"
          value={how}
          onChange={setHow}
          options={[
            { value: "hand", label: "By hand" },
            { value: "transaction", label: "From a transaction" },
          ]}
        />
        {how === "transaction" ? (
          <FromTransaction chosen={transaction} />
        ) : today ? (
          <ByHand today={today} />
        ) : status.isError ? (
          <ErrorState
            title="Couldn’t load the form"
            onRetry={() => void status.refetch()}
          >
            Your data is safe. Check your connection and try again.
          </ErrorState>
        ) : (
          <Skeleton className="h-64" />
        )}
      </div>
    </Sheet>
  );
}

/** Saves, then shows the new bill's page. */
function useAdd() {
  const write = useWrite();
  const navigate = useNavigate();
  const [sent, setSent] = useState(false);
  return {
    sent,
    add: (name: string, body: Parameters<typeof post>[0]) => {
      setSent(true);
      write({
        title: `${name} added`,
        run: () =>
          post(body).catch((error) => {
            setSent(false);
            throw error;
          }),
        done: (bill) =>
          void navigate({
            to: "/recurring/$id",
            params: { id: bill.id },
            replace: true,
            resetScroll: false,
          }),
      });
    },
  };
}

const post = (
  body:
    | { transactionId: string; interval: Interval }
    | {
        name: string;
        amountCents: number;
        interval: Interval;
        nextDate: string;
        categoryId: string | null;
        expectedCreditCents: number | null;
      },
) => unwrap(api.POST("/api/v1/recurrings", { body }));

function ByHand({ today }: { today: string }) {
  const categories = useCategories().data?.categories ?? [];
  const { add, sent } = useAdd();
  const [way, setWay] = useState<"out" | "in">("out");
  const [name, setName] = useState("");
  const [size, setSize] = useState<number | null>(null);
  const [interval, setInterval] = useState<Interval>("monthly");
  const [date, setDate] = useState(today);
  const [category, setCategory] = useState<string | null>(null);
  const [share, setShare] = useState<number | null>(null);
  const [shareBad, setShareBad] = useState(false);
  const tooBig = way === "out" && !!share && !!size && share > size;
  const ok =
    !!name.trim() &&
    !!size &&
    !!date &&
    !tooBig &&
    !(way === "out" && shareBad) &&
    !sent;
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok)
          add(name.trim(), {
            name: name.trim(),
            amountCents: way === "out" ? -size : size,
            interval,
            nextDate: date,
            categoryId: category,
            expectedCreditCents: way === "out" && share ? share : null,
          });
      }}
    >
      <SegmentedControl
        label="Which way"
        value={way}
        onChange={(next) => {
          setWay(next);
          // Pay and the like is no reason for a bill.
          if (
            next === "out" &&
            categories.find((c) => c.id === category)?.type === "income"
          )
            setCategory(null);
        }}
        options={[
          { value: "out", label: "A bill" },
          { value: "in", label: "Income" },
        ]}
      />
      <TextField
        label="Name"
        hint="As your bank writes it, and charges will match by themselves."
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <MoneyField label="Amount" onCents={setSize} />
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
      <BillCategory
        income={way === "in"}
        categories={categories}
        value={category}
        onChange={setCategory}
      />
      {way === "out" && (
        <MoneyField
          label="Roommate’s expected share"
          hint="Leave empty if nobody shares it."
          onCents={(cents, bad) => {
            setShare(cents);
            setShareBad(bad);
          }}
        />
      )}
      {tooBig && (
        <p role="alert" className="text-small text-over">
          The share can’t be more than the bill.
        </p>
      )}
      <Button type="submit" variant="primary" disabled={!ok}>
        Add bill
      </Button>
    </form>
  );
}

function FromTransaction({ chosen }: { chosen?: string }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState(chosen);
  const [interval, setInterval] = useState<Interval>("monthly");
  const { add, sent } = useAdd();
  const found = useQuery({
    queryKey: [...keys.transactions, "pick", text],
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (
        await unwrap(
          api.GET("/api/v1/transactions", {
            params: {
              query: { limit: 8, ...(text && { search: text }) },
            },
          }),
        )
      ).items,
  });
  const one = useQuery({
    queryKey: [...keys.transactions, "one", chosen],
    enabled: !!chosen,
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/transactions/{id}", {
          params: { path: { id: chosen! } },
        }),
      ),
  });
  const rows = [...(one.data ? [one.data] : []), ...(found.data ?? [])].filter(
    (t, i, all) => all.findIndex((o) => o.id === t.id) === i,
  );
  const row = rows.find((t) => t.id === picked);
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (row && !sent)
          add(row.merchant, { transactionId: row.id, interval });
      }}
    >
      <TextField
        label="Find a transaction"
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <ul aria-label="Transactions" className="divide-y divide-line">
        {rows.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              aria-pressed={t.id === picked}
              onClick={() => setPicked(t.id)}
              className={cn(
                "flex min-h-11 w-full items-center gap-3 rounded-control px-2 py-2 text-left",
                t.id === picked ? "bg-accent-wash" : "hover:bg-hover",
              )}
            >
              <span className="tabular w-12 shrink-0 text-small text-ink-2">
                {shortDate(t.date)}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">
                {t.merchant}
              </span>
              <MoneyAmount cents={t.amountCents} kind="flow" size="row" />
            </button>
          </li>
        ))}
      </ul>
      {((found.isError && !found.data) || (one.isError && !one.data)) && (
        <ErrorState
          title="Couldn’t load transactions"
          onRetry={() => {
            if (found.isError) void found.refetch();
            if (one.isError) void one.refetch();
          }}
        >
          Your data is safe. Check your connection and try again.
        </ErrorState>
      )}
      {found.isPending && rows.length === 0 && <Skeleton className="h-40" />}
      {found.data && rows.length === 0 && (
        <p className="text-small text-ink-3">No transactions match that.</p>
      )}
      <Select
        label="How often"
        options={intervalOptions}
        value={interval}
        onChange={setInterval}
      />
      <Button type="submit" variant="primary" disabled={!row || sent}>
        {row ? `Add ${row.merchant}` : "Pick a transaction"}
      </Button>
    </form>
  );
}
