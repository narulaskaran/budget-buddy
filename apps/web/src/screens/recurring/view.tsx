import { useState } from "react";
import { CategoryMark } from "@/components/category";
import { Tag } from "@/components/tag";
import { MoneyAmount } from "@/components/money-amount";
import { Panel, Section } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { TextField, MoneyField, Select } from "@/components/ui/field";
import { PageHeader } from "@/shell/page-header";
import { shortDate } from "@/lib/date";
import type { Category } from "@/types";
import {
  Content,
  type Status,
  Figure,
  row,
  list,
  meta,
  stack,
} from "../shared";
type Draft = {
  name: string;
  category: string;
  amount: number | null;
  interval: string;
  date: string;
  share: number | null;
};
export type Bill = {
  id: string;
  category: Category;
  name: string;
  cents: number;
  date: string;
  state: "Paid" | "Upcoming" | "Overdue" | "Probably ended";
  old?: number;
  share: number;
  interval: string;
  charges: { date: string; cents: number }[];
};
export type RecurringProps = Status & {
  bills: Bill[];
  month: string;
  remaining: number;
  yearly: number;
  suggestions: (Bill & { reason: string })[];
  categories: Category[];
  onDecide: (id: string, accept: boolean) => void;
  onAction: (id: string, action: "Skip once" | "Stop" | "Dismiss") => void;
  onSave: (draft: Draft, id?: string) => void;
  onPick: () => void;
};
export function Recurring(p: RecurringProps) {
  const [active, set] = useState<Bill | "new">();
  const add = (
    <Button variant="primary" size="sm" onClick={() => set("new")}>
      Add bill
    </Button>
  );
  const timeline = (ended: boolean) => (
    <Panel className={list}>
      {p.bills
        .filter((b) => (b.state === "Probably ended") === ended)
        .map((b) => (
          <button
            key={b.id}
            className="flex w-full items-center gap-3 py-4 text-left hover:bg-hover"
            onClick={() => set(b)}
          >
            <span className="tabular w-11 shrink-0 text-small text-ink-2">
              {shortDate(b.date)}
            </span>
            <CategoryMark category={b.category} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 break-words font-medium">
                {b.name}
              </span>
              <Tag
                tone={
                  b.state === "Overdue"
                    ? "over"
                    : b.state === "Paid"
                      ? "good"
                      : "neutral"
                }
              >
                {b.state}
              </Tag>
            </span>
            <span className="text-right">
              <MoneyAmount cents={b.cents} size="row" />
              {b.old !== undefined && (
                <span className={"block " + meta}>
                  Was <MoneyAmount cents={b.old} />
                </span>
              )}
            </span>
          </button>
        ))}
    </Panel>
  );
  return (
    <>
      <PageHeader title="Recurring" actions={add} />
      <Content
        {...p}
        empty="Keep track of bills and subscriptions"
        action={add}
      >
        <div className="mb-8 flex flex-wrap items-end gap-x-12 gap-y-3">
          <div>
            <p className="text-body font-medium text-ink-2">
              Still to come in {p.month}
            </p>
            <MoneyAmount
              className="mt-3 -ml-0.5"
              cents={p.remaining}
              size={p.remaining > 999999 ? "large" : "hero"}
            />
          </div>
          <Figure label="Yearly cost" cents={p.yearly} />
        </div>
        <div className="grid items-start gap-8 lg:grid-cols-[3fr_2fr]">
          <Section title={p.month + " timeline"}>{timeline(false)}</Section>
          <div className="grid min-w-0 gap-8">
            <Section title="Suggestions">
              {p.suggestions.length ? (
                <Panel className={list}>
                  {p.suggestions.map((b) => (
                    <div key={b.id} className="grid gap-2 py-4">
                      <div className={row}>
                        <strong className="truncate">{b.name}</strong>
                        <MoneyAmount cents={b.cents} />
                      </div>
                      <p className={meta}>{b.reason}</p>
                      {b.charges.map((c) => (
                        <div key={c.date} className={row + " " + meta}>
                          {shortDate(c.date)}
                          <MoneyAmount cents={c.cents} />
                        </div>
                      ))}
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={() => p.onDecide(b.id, true)}
                        >
                          Confirm
                        </Button>
                        <Button
                          variant="quiet"
                          size="sm"
                          onClick={() => p.onDecide(b.id, false)}
                        >
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  ))}
                </Panel>
              ) : (
                <p className="text-aside">All caught up.</p>
              )}
            </Section>
            {p.bills.some((b) => b.state === "Probably ended") && (
              <Section title="Probably ended">{timeline(true)}</Section>
            )}
          </div>
        </div>
      </Content>
      <Drawer
        title={active === "new" ? "Add bill" : (active?.name ?? "Bill")}
        open={!!active}
        onOpenChange={(v) => {
          if (!v) set(undefined);
        }}
      >
        {active && (
          <Editor
            p={p}
            bill={active === "new" ? undefined : active}
            close={() => set(undefined)}
          />
        )}
      </Drawer>
    </>
  );
}
function Editor({
  p,
  bill: b,
  close,
}: {
  p: RecurringProps;
  bill?: Bill;
  close: () => void;
}) {
  const [f, set] = useState<Draft>({
    name: b?.name ?? "",
    category: b?.category.id ?? p.categories[0]?.id ?? "",
    amount: b?.cents ?? null,
    interval: b?.interval ?? "Monthly",
    date: b?.date ?? "",
    share: b?.share ?? 0,
  });
  return (
    <div className={stack}>
      {!b && <Button onClick={p.onPick}>Choose a transaction</Button>}
      {b?.charges.map((c) => (
        <div key={c.date} className={row}>
          {shortDate(c.date)}
          <MoneyAmount cents={c.cents} />
        </div>
      ))}
      <TextField
        label="Bill name"
        value={f.name}
        onChange={(e) => set({ ...f, name: e.target.value })}
      />
      <Select
        label="Category"
        options={p.categories.map((c) => ({ value: c.id, label: c.name }))}
        value={f.category}
        onChange={(category) => set({ ...f, category })}
      />
      <MoneyField
        label="Amount"
        defaultCents={f.amount ?? undefined}
        onCents={(amount) => set({ ...f, amount })}
      />
      <Select
        label="Interval"
        options={["Weekly", "Monthly", "Quarterly", "Yearly"].map((value) => ({
          value,
          label: value,
        }))}
        value={f.interval}
        onChange={(interval) => set({ ...f, interval })}
      />
      <TextField
        type="date"
        label="Next date"
        value={f.date}
        onChange={(e) => set({ ...f, date: e.target.value })}
      />
      <MoneyField
        label="Roommate’s expected share"
        defaultCents={f.share ?? undefined}
        onCents={(share) => set({ ...f, share })}
      />
      <Button
        disabled={
          !f.name.trim() ||
          !f.amount ||
          !f.date ||
          f.share === null ||
          f.share > f.amount
        }
        variant="primary"
        onClick={() => {
          p.onSave(f, b?.id);
          close();
        }}
      >
        Save bill
      </Button>
      {b && (
        <div className={row}>
          {(["Skip once", "Stop", "Dismiss"] as const).map((a) => (
            <Button
              key={a}
              size="sm"
              onClick={() => {
                p.onAction(b.id, a);
                close();
              }}
            >
              {a}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
