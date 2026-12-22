import { useState } from "react";
import { transactions, categories, TODAY } from "@/sample/data";
import { TransactionList } from "@/components/transaction-list";
import { notify } from "@/components/ui/toast";
import { PageHeader } from "@/shell/page-header";
import { fieldText } from "@/lib/money";
import { state, type Demo } from "../demo";
import { TransactionDrawer } from "./view";
export default function Sample(d: Demo) {
  const [index, set] = useState(3);
  const rows = transactions.toReversed();

  return (
    <>
      <PageHeader title="Transactions" />
      <TransactionList
        txns={rows}
        today={TODAY}
        onSelect={(r) => set(rows.indexOf(r))}
      />
      <SampleDrawer {...d} rows={rows} index={index} set={set} />
    </>
  );
}
export function SampleDrawer({
  rows,
  index,
  set,
  ...d
}: Demo & {
  rows: typeof transactions;
  index: number;
  set: (index: number) => void;
}) {
  const t = rows[index];
  if (!t) return null;
  const done = () => notify("Sample change");
  const { status, retry } = state(d);
  return (
    <TransactionDrawer
      status={status}
      retry={retry}
      detail={
        status === "ready"
          ? {
              txn: t,
              kind: t.transfer
                ? "transfer"
                : t.income
                  ? "income"
                  : t.refund
                    ? "refund"
                    : "regular",
              kindChosen: false,
              renamed: false,
              categoryFrom: "From your bank",
              categoryChanged: false,
              categoryId: t.category?.id ?? "",
              tags: ["Weekend"],
              reviewed: !t.needsReview,
              bankText:
                d.example === "awkward"
                  ? "CONTACTLESS PURCHASE AT THE NEIGHBORHOOD COOPERATIVE MARKET AND COMMUNITY KITCHEN · TERMINAL 004"
                  : t.merchant.toUpperCase() + " · POS 004",
              boughtOn: null,
              links: t.refund
                ? [
                    {
                      id: "dinner",
                      label: "Refund of",
                      detail: "The original purchase",
                      cents: t.amountCents,
                    },
                  ]
                : [],
              bill: null,
              history: [
                {
                  id: "1",
                  label: "Added tag Weekend",
                  when: `You · ${TODAY}`,
                  shared: false,
                  undoable: true,
                },
              ],
              parts:
                t.splits?.map((s) => ({
                  category: s.category?.id ?? "",
                  text: fieldText(Math.abs(s.amountCents)),
                  percent: false,
                })) ?? [],
            }
          : null
      }
      categories={Object.values(categories)}
      knownTags={["Weekend", "Trip"]}
      onClose={() => set(-1)}
      previous={index ? () => set(index - 1) : undefined}
      next={index < rows.length - 1 ? () => set(index + 1) : undefined}
      onLink={(id) => set(rows.findIndex((r) => r.id === id))}
      onBills={done}
      onUndo={done}
      onAction={done}
    />
  );
}
