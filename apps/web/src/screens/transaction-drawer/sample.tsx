import { useState } from "react";
import { transactions, categories, TODAY } from "@/sample/data";
import { TransactionList } from "@/components/transaction-list";
import { notify } from "@/components/ui/toast";
import { PageHeader } from "@/shell/page-header";
import { parseCents } from "@/lib/money";
import { state, type Demo } from "../demo";
import { TransactionDrawer } from "./view";
export default function Sample(d: Demo) {
  const [index, set] = useState(3);
  const rows = transactions.toReversed();
  const t = rows[index];
  const done = () => notify("Sample change");
  return (
    <>
      <PageHeader title="Transactions" />
      <TransactionList
        txns={rows}
        today={TODAY}
        onSelect={(r) => set(rows.indexOf(r))}
      />
      {t && (
        <TransactionDrawer
          {...state(d)}
          txn={t}
          fields={{
            merchant: t.merchant,
            category: t.category?.id ?? "",
            tags: "Weekend",
            note: "",
            reviewed: !t.needsReview,
            excluded: false,
            type: t.transfer
              ? "Transfer"
              : t.income
                ? "Income"
                : t.refund
                  ? "Refund"
                  : "Spending",
          }}
          bankText={
            d.example === "awkward"
              ? "CONTACTLESS PURCHASE AT THE NEIGHBORHOOD COOPERATIVE MARKET AND COMMUNITY KITCHEN · TERMINAL 004"
              : t.merchant.toUpperCase() + " · POS 004"
          }
          posted={t.pending ? null : TODAY}
          source="Bank category"
          history={[
            { id: "1", label: "You added Weekend", when: "Today · 9:12 am" },
          ]}
          links={t.refund ? [{ label: "Original purchase", id: "dinner" }] : []}
          categories={Object.values(categories)}
          parts={[]}
          resolve={(part) => {
            const n = parseCents(part.text);
            return n === null || n > 10000
              ? null
              : Math.round((Math.abs(t.amountCents) * n) / 10000);
          }}
          spread={Object.fromEntries(
            [3, 6, 12].map((n) => [
              n,
              Array.from({ length: n }, (_, i) => ({
                month: new Date(Date.UTC(2026, 2 + i)).toLocaleString("en-US", {
                  month: "long",
                  year: "numeric",
                  timeZone: "UTC",
                }),
                cents:
                  Math.floor(Math.abs(t.amountCents) / n) +
                  Number(i < Math.abs(t.amountCents) % n),
              })),
            ]),
          )}
          onClose={() => set(-1)}
          previous={index ? () => set(index - 1) : undefined}
          next={index < rows.length - 1 ? () => set(index + 1) : undefined}
          onSave={done}
          onRule={done}
          onSplit={done}
          onSpread={done}
          onUndo={done}
          onLink={(id) => set(rows.findIndex((r) => r.id === id))}
        />
      )}
    </>
  );
}
