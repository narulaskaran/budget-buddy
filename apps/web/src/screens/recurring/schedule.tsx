// Schedule a charge that is coming: the amount and the day, from a bill's email.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { MoneyField, Select, TextField } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useCategories, useStatus } from "@/lib/queries";
import { scheduleCharge, useWrite } from "./data";
import { Sheet, useClose } from "./sheet";

export default function ScheduleCharge() {
  const status = useStatus();
  const today = status.data?.today;
  return (
    <Sheet
      title="Schedule a charge"
      description="For a charge you know is coming. It counts against this month now, matches itself when it arrives, and you’re told if it never does."
    >
      {today ? (
        <Form today={today} />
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
    </Sheet>
  );
}

function Form({ today }: { today: string }) {
  const categories = useCategories().data?.categories ?? [];
  const write = useWrite();
  const close = useClose();
  const [sent, setSent] = useState(false);
  const [merchant, setMerchant] = useState("");
  const [size, setSize] = useState<number | null>(null);
  const [bad, setBad] = useState(false);
  const [date, setDate] = useState(today);
  const [category, setCategory] = useState("");
  const [note, setNote] = useState("");
  const ok = !!merchant.trim() && !!size && !bad && !!date && !sent;
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        setSent(true);
        const name = merchant.trim();
        write({
          title: `${name} scheduled`,
          run: () =>
            scheduleCharge({
              merchant: name,
              amountCents: size,
              dueDate: date,
              categoryId: category || null,
              note: note.trim() || null,
            }).catch((error) => {
              setSent(false);
              throw error;
            }),
          done: close,
        });
      }}
    >
      <TextField
        label="Merchant"
        hint="As your bank writes it, so the charge matches by itself."
        value={merchant}
        onChange={(e) => setMerchant(e.target.value)}
      />
      <MoneyField
        label="Amount"
        hint="What will be charged."
        onCents={(cents, invalid) => {
          setSize(cents);
          setBad(invalid);
        }}
      />
      <TextField
        type="date"
        label="Day it’s taken"
        value={date}
        onChange={(e) => setDate(e.target.value)}
      />
      <Select
        label="Category"
        options={[
          { value: "", label: "Uncategorized" },
          ...categories.map((c) => ({
            value: c.id,
            label: `${c.emoji} ${c.name}`,
          })),
        ]}
        value={category}
        onChange={setCategory}
      />
      <TextField
        label="Note"
        hint="Optional. Where you heard of it."
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <Button type="submit" variant="primary" disabled={!ok}>
        Schedule it
      </Button>
    </form>
  );
}
