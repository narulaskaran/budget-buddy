import { useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { TextField, Select, Checkbox } from "@/components/ui/field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { MoneyAmount } from "@/components/money-amount";
import { shortDate } from "@/lib/date";
import { parseCents, fieldText } from "@/lib/money";
import type { Txn, Category } from "@/types";
import { Content, type Status, stack, meta, row } from "../shared";
type Fields = {
  merchant: string;
  category: string;
  tags: string;
  note: string;
  type: string;
  excluded: boolean;
  reviewed: boolean;
};
type Part = { category: string; text: string; percent: boolean };
export type DetailProps = Status & {
  txn: Txn;
  fields: Fields;
  bankText: string;
  posted: string | null;
  source: string;
  links: { label: string; id: string }[];
  history: { id: string; label: string; when: string }[];
  categories: Category[];
  parts: Part[];
  spread: Record<number, { month: string; cents: number }[]>;
  onClose: () => void;
  previous?: () => void;
  next?: () => void;
  onLink: (id: string) => void;
  onUndo: (id: string) => void;
  onSave: (f: Fields) => void;
  onRule: (f: Fields) => void;
  onSplit: (parts: Part[]) => void;
  onSpread: (months: number) => void;
  resolve: (part: Part) => number | null;
};
export function TransactionDrawer(p: DetailProps) {
  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) p.onClose();
      }}
      title={p.status === "ready" ? p.txn.merchant : "Transaction"}
      description={p.txn.account}
    >
      <Content
        {...p}
        empty="This transaction is no longer here"
        action={<Button onClick={p.onClose}>Back to ledger</Button>}
      >
        <Editor key={p.txn.id} {...p} />
      </Content>
    </Drawer>
  );
}
function Editor(p: DetailProps) {
  const [tab, set] = useState("Details");
  const [f, edit] = useState(p.fields);
  const blank = { category: f.category, text: "", percent: false };
  const [parts, split] = useState(p.parts.length ? p.parts : [blank, blank]);
  const [months, spread] = useState("3");
  const total = Math.abs(p.txn.amountCents);
  const amounts = parts.map((part) =>
    part.percent ? p.resolve(part) : parseCents(part.text),
  );
  const left = total - amounts.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const options = p.categories.map((c) => ({ value: c.id, label: c.name }));
  return (
    <div className={stack}>
      <div className={row}>
        <MoneyAmount
          cents={p.txn.amountCents}
          kind="flow"
          neutral={p.txn.transfer}
          size="large"
        />
        <div>
          <Button size="sm" disabled={!p.previous} onClick={p.previous}>
            Previous
          </Button>{" "}
          <Button size="sm" disabled={!p.next} onClick={p.next}>
            Next
          </Button>
        </div>
      </div>
      <div className={meta + " break-words"}>
        {p.bankText}
        <br />
        {shortDate(p.txn.date)} ·{" "}
        {p.posted ? "Posted " + shortDate(p.posted) : "Pending"} · {p.source}
      </div>
      <SegmentedControl
        label="Transaction tools"
        value={tab}
        onChange={set}
        options={["Details", "Split", "Spread", "History"].map((label) => ({
          label,
          value: label,
        }))}
      />
      {tab === "Details" && (
        <>
          <TextField
            label="Merchant"
            value={f.merchant}
            onChange={(e) => edit({ ...f, merchant: e.target.value })}
          />
          <Select
            label="Category"
            value={f.category}
            options={[{ value: "", label: "Uncategorised" }, ...options]}
            onChange={(category) => edit({ ...f, category })}
          />
          <Select
            label="Type"
            value={f.type}
            options={["Spending", "Income", "Refund", "Transfer"].map(
              (value) => ({ value, label: value }),
            )}
            onChange={(type) => edit({ ...f, type })}
          />
          {(["tags", "note"] as const).map((k) => (
            <TextField
              key={k}
              label={k === "tags" ? "Tags" : "Note"}
              value={f[k]}
              onChange={(e) => edit({ ...f, [k]: e.target.value })}
            />
          ))}
          <div className={row}>
            <Checkbox
              label="Excluded"
              checked={f.excluded}
              onChange={(excluded) => edit({ ...f, excluded })}
            />
            <Checkbox
              label="Reviewed"
              checked={f.reviewed}
              onChange={(reviewed) => edit({ ...f, reviewed })}
            />
          </div>
          {p.links.map((l) => (
            <Button key={l.id} onClick={() => p.onLink(l.id)}>
              {l.label}
            </Button>
          ))}
          <Button variant="primary" onClick={() => p.onSave(f)}>
            Save changes
          </Button>
          <Button variant="quiet" onClick={() => p.onRule(f)}>
            Always do this for this merchant
          </Button>
        </>
      )}
      {tab === "Split" && (
        <>
          <div
            role="status"
            className={row + " sticky top-0 z-10 bg-raised py-3"}
          >
            {left < 0 ? "Over by" : "Left to assign"}
            <MoneyAmount cents={Math.abs(left)} size="figure" />
          </div>
          {parts.map((part, i) => {
            const update = (change: Partial<Part>) =>
              split(
                parts.map((item, j) =>
                  i === j ? { ...item, ...change } : item,
                ),
              );
            return (
              <div key={i} className="grid gap-2 border-t border-line pt-3">
                <Select
                  label={"Part " + (i + 1)}
                  value={part.category}
                  options={options}
                  onChange={(category) => update({ category })}
                />
                <div className="flex items-end gap-2">
                  <TextField
                    inputMode="decimal"
                    label={part.percent ? "Percentage" : "Amount"}
                    value={part.text}
                    onChange={(e) => update({ text: e.target.value })}
                  />
                  <Button
                    onClick={() => update({ percent: !part.percent, text: "" })}
                  >
                    {part.percent ? "Use $" : "Use %"}
                  </Button>
                </div>
                <div className={row}>
                  <Button
                    size="sm"
                    disabled={left + (amounts[i] ?? 0) <= 0}
                    onClick={() =>
                      update({
                        percent: false,
                        text: fieldText(left + (amounts[i] ?? 0)),
                      })
                    }
                  >
                    Assign rest
                  </Button>
                  {parts.length > 2 && (
                    <Button
                      size="sm"
                      onClick={() => split(parts.filter((_, j) => j !== i))}
                    >
                      Remove
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
          <Button onClick={() => split([...parts, blank])}>Add part</Button>
          <Button
            variant="primary"
            disabled={
              left !== 0 ||
              amounts.some((n) => !n) ||
              parts.some((a) => !a.category)
            }
            onClick={() => p.onSplit(parts)}
          >
            Save split
          </Button>
          <Button variant="quiet" onClick={() => p.onSplit([])}>
            Restore original
          </Button>
        </>
      )}
      {tab === "Spread" && (
        <>
          <SegmentedControl
            label="Months"
            options={["3", "6", "12"].map((value) => ({
              value,
              label: value + " mo",
            }))}
            value={months}
            onChange={spread}
          />
          {p.spread[Number(months)]?.map((m) => (
            <div key={m.month} className={row}>
              {m.month}
              <MoneyAmount cents={m.cents} />
            </div>
          ))}
          <Button variant="primary" onClick={() => p.onSpread(Number(months))}>
            Save spread
          </Button>
        </>
      )}
      {tab === "History" &&
        (p.history.length ? (
          p.history.map((h) => (
            <div key={h.id} className={row}>
              <div>
                {h.label}
                <p className={meta}>{h.when}</p>
              </div>
              <Button size="sm" onClick={() => p.onUndo(h.id)}>
                Undo
              </Button>
            </div>
          ))
        ) : (
          <p>No changes yet.</p>
        ))}
    </div>
  );
}
