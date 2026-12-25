// The choices behind the filter button, and the three that are typed: dates,
// amount and words.
import { useState } from "react";
import type { Filter, FilterField } from "@/components/filter-bar";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { MoneyField, TextField } from "@/components/ui/field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { fullDate, monthAndYear } from "@/lib/date";
import { formatMoney } from "@/lib/money";
import { addMonths, monthDates, monthOf } from "@/lib/months";
import type { CatalogCategory } from "@/lib/queries";
import { stack } from "../shared";

type Typed = "dates" | "amount" | "words";
export type Editing = { field: Typed; current?: Filter };

function datesName(value: string): string {
  const [from = "", to = ""] = value.split(",");
  if (from && to) {
    const month = monthOf(from);
    const whole = monthDates(month);
    if (from === whole.from && to === whole.to) return monthAndYear(month);
    return `${fullDate(from)} – ${fullDate(to)}`;
  }
  return from ? `from ${fullDate(from)}` : `up to ${fullDate(to)}`;
}

const dollars = (cents: number) => formatMoney(cents, "balance", "auto");

/** Amounts are signed as the bank signs them: money out is below zero. */
function amountName(value: string): string {
  const [low, high] = value
    .split(",")
    .map((side) => (side === "" ? undefined : Number(side)));
  if (high !== undefined && high < 0) {
    if (low === undefined) return `spent ${dollars(-high)} or more`;
    return high === -1
      ? `spent up to ${dollars(-low)}`
      : `spent ${dollars(-high)} to ${dollars(-low)}`;
  }
  if (low !== undefined && low > 0) {
    if (high === undefined) return `received ${dollars(low)} or more`;
    return low === 1
      ? `received up to ${dollars(high)}`
      : `received ${dollars(low)} to ${dollars(high)}`;
  }
  return `${low === undefined ? "any" : dollars(low)} to ${high === undefined ? "any" : dollars(high)}`;
}

export function filterFields({
  categories,
  groups,
  accounts,
  tags,
  today,
  edit,
}: {
  categories: CatalogCategory[];
  groups: { id: string; name: string }[];
  accounts: { id: string; name: string }[];
  tags: { id: string; name: string }[];
  today: string;
  edit: (editing: Editing) => void;
}): FilterField[] {
  const named = (rows: { id: string; name: string }[]) =>
    rows.map((row) => ({ id: row.id, label: row.name }));
  const month = today ? monthOf(today) : undefined;
  const fields: FilterField[] = [
    {
      field: "categories",
      label: "Category",
      options: [
        { id: "none", label: "Uncategorized" },
        ...categories.map((category) => ({
          id: category.id,
          label: category.name,
          category,
        })),
      ],
    },
    { field: "groups", label: "Group", options: named(groups) },
    { field: "accounts", label: "Account", options: named(accounts) },
    {
      field: "dates",
      label: "Dates",
      options: month
        ? Array.from({ length: 6 }, (_, i) => {
            const each = addMonths(month, -i);
            const { from, to } = monthDates(each);
            return { id: `${from},${to}`, label: monthAndYear(each) };
          })
        : [],
      describe: datesName,
      custom: {
        label: "Other dates…",
        onSelect: (current) => edit({ field: "dates", current }),
      },
    },
    {
      field: "amount",
      label: "Amount",
      options: [",-5000", ",-10000", ",-50000", "10000,"].map((id) => ({
        id,
        label: amountName(id),
      })),
      describe: amountName,
      custom: {
        label: "Other amount…",
        onSelect: (current) => edit({ field: "amount", current }),
      },
    },
    {
      field: "types",
      label: "Type",
      options: [
        { id: "regular", label: "Spending" },
        { id: "income", label: "Income" },
        { id: "transfer", label: "Transfer" },
      ],
    },
    {
      field: "status",
      label: "Status",
      options: [
        { id: "pending", label: "Pending" },
        { id: "excluded", label: "Excluded" },
        { id: "needsReview", label: "Needs review" },
        { id: "unanswered", label: "Unanswered transfer" },
        { id: "uncategorized", label: "Uncategorized" },
        { id: "budgetDate", label: "By budget date" },
      ],
    },
    { field: "tags", label: "Tag", options: named(tags) },
    {
      field: "words",
      label: "Text",
      options: [],
      negatedOnly: true,
      describe: (value) => `“${value}”`,
      custom: {
        label: "Words to leave out…",
        onSelect: (current) => edit({ field: "words", current }),
      },
    },
  ];
  return fields.filter((f) => f.options.length || f.custom);
}

const titles = {
  dates: "Filter by dates",
  amount: "Filter by amount",
  words: "Leave out words",
};

export function FilterEditor({
  editing,
  onClose,
  onApply,
}: {
  editing: Editing;
  onClose: () => void;
  onApply: (filter: Filter, replacing?: Filter) => void;
}) {
  const { field, current } = editing;
  const [low, high] = (current?.value ?? ",").split(",");
  const [from, setFrom] = useState(field === "dates" ? low! : "");
  const [to, setTo] = useState(field === "dates" ? high! : "");
  const [words, setWords] = useState(
    field === "words" && current ? current.value : "",
  );
  const spent = !(field === "amount" && Number(low) > 0);
  const [direction, setDirection] = useState<"spent" | "received">(
    spent ? "spent" : "received",
  );
  const size = (text: string | undefined) =>
    field === "amount" && text && Math.abs(Number(text)) > 1
      ? Math.abs(Number(text))
      : null;
  const [least, setLeast] = useState(size(spent ? high : low));
  const [most, setMost] = useState(size(spent ? low : high));
  const [leastBad, setLeastBad] = useState(false);
  const [mostBad, setMostBad] = useState(false);
  const maxCents = 999_999_999_999;
  const amountBad =
    leastBad ||
    mostBad ||
    (most !== null && (most < 1 || most > maxCents)) ||
    (least !== null && least > maxCents) ||
    (least !== null && most !== null && least > most);
  const value =
    field === "words"
      ? words.trim()
      : field === "dates"
        ? (from || to) && (!from || !to || from <= to)
          ? `${from},${to}`
          : ""
        : amountBad
          ? ""
          : direction === "spent"
            ? `${most === null ? "" : -most},${least === null || least === 0 ? -1 : -least}`
            : `${least === null || least === 0 ? 1 : least},${most ?? ""}`;
  return (
    <Drawer
      open
      title={titles[field]}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <form
        className={stack}
        onSubmit={(event) => {
          event.preventDefault();
          if (!value) return;
          onApply(
            {
              field,
              value,
              // Words can only be left out; the search box is for finding.
              negated: field === "words" || !!current?.negated,
            },
            current,
          );
          onClose();
        }}
      >
        {field === "dates" ? (
          <>
            <TextField
              label="From"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <TextField
              label="To"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </>
        ) : field === "amount" ? (
          <>
            <SegmentedControl
              label="Direction"
              value={direction}
              onChange={setDirection}
              options={[
                { value: "spent", label: "Spent" },
                { value: "received", label: "Received" },
              ]}
            />
            <MoneyField
              label="At least"
              defaultCents={least ?? undefined}
              onCents={setLeast}
              onInvalid={setLeastBad}
            />
            <MoneyField
              label="At most"
              defaultCents={most ?? undefined}
              onCents={setMost}
              onInvalid={setMostBad}
            />
          </>
        ) : (
          <TextField
            label="Hide transactions that mention"
            value={words}
            onChange={(e) => setWords(e.target.value)}
          />
        )}
        <Button type="submit" variant="primary" disabled={!value}>
          Apply filter
        </Button>
      </form>
    </Drawer>
  );
}
