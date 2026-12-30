import { SampleDrawer } from "../transaction-drawer/sample";
import { useState } from "react";
import { allCategories, categories, transactions, TODAY } from "@/sample/data";
import { notify } from "@/components/ui/toast";
import { state, type Demo } from "../demo";
import { Transactions, type Query } from "./view";
import type { Category, Txn } from "@/types";
/** Under a category, and counted as what it is. */
function filed(category?: Category, type = category?.type) {
  return {
    category: category ?? null,
    income: type === "income",
    transfer: type === "transfer",
  };
}
export default function Sample(d: Demo) {
  const [index, open] = useState(-1);
  const [query, set] = useState<Query>({
    search: "",
    filters: [],
    review: false,
  });
  const [rows, update] = useState<Txn[]>(() => [
    ...[
      "Market Hall",
      "Eastside Rail",
      "Neighborhood Bakery",
      "Garden Supply",
      "Museum Shop",
      "Coastline Outfitters",
    ].map((merchant, i) => ({
      ...transactions[4]!,
      id: "new" + i,
      merchant:
        i === 0 && d.example === "awkward"
          ? "The very long neighborhood cooperative market and local grocery store"
          : merchant,
      date: TODAY,
      amountCents:
        i === 0 && d.example === "awkward"
          ? -987654321
          : -[4520, 320, 745, 1800, 2200, 8200][i]!,
      category: Object.values(categories)[i % 4]!,
      ...(i === 1 && {
        needsReview: true,
        suggestion: {
          category: categories.transport,
          agent: "Claude",
          reason: "It is a train ticket.",
        },
      }),
      excluded: i === 3,
      spreadMonths: i === 5 ? 3 : undefined,
      splits:
        i === 0 && d.example !== "awkward"
          ? [
              { category: categories.groceries, amountCents: -4000 },
              { category: categories.dining, amountCents: -520 },
            ]
          : undefined,
    })),
    ...transactions.toReversed(),
  ]);
  const [prior, save] = useState<Txn[]>();
  const cats = allCategories;
  const txns: Txn[] = rows
    .map<Txn>((t) => ({ ...t, question: t.needsReview && t.transfer }))
    .filter(
      (t) =>
        (!query.review || t.needsReview) &&
        t.merchant.toLowerCase().includes(query.search.toLowerCase()) &&
        query.filters.every(
          (f) =>
            ((f.field === "category" ? t.category?.id : t.account) ===
              f.value) !==
            f.negated,
        ),
    );
  return (
    <>
      <SampleDrawer {...d} rows={txns} index={index} set={open} />
      <Transactions
        {...state(d)}
        today={TODAY}
        txns={txns}
        categories={cats}
        fields={[
          {
            field: "category",
            label: "Category",
            options: cats.map((category) => ({
              id: category.id,
              label: category.name,
              category,
            })),
          },
          {
            field: "account",
            label: "Account",
            options: [...new Set(rows.map((t) => t.account))].map((id) => ({
              id,
              label: id,
            })),
          },
        ]}
        count={txns.length}
        remaining={rows.filter((t) => t.needsReview).length}
        net={txns.reduce(
          (n, t) =>
            t.pending || t.excluded || t.transfer ? n : n + t.amountCents,
          0,
        )}
        query={query}
        onQuery={set}
        onConnect={() => notify("Sample bank")}
        onOpen={(t) => open(txns.indexOf(t))}
        onUndo={() => {
          if (prior) {
            update(prior);
            save(undefined);
          }
        }}
        onEdit={(ids, edit, value, type) => {
          save(rows);
          update(
            rows.map((t) =>
              (ids === "all" ? txns.includes(t) : ids.includes(t.id))
                ? {
                    ...t,
                    needsReview: false,
                    ...(edit === "Category"
                      ? filed(
                          cats.find((c) => c.id === value),
                          type,
                        )
                      : edit === "Exclude"
                        ? { excluded: true }
                        : edit === "Spending"
                          ? { transfer: false }
                          : {}),
                  }
                : t,
            ),
          );
          notify(edit, () => update(rows));
        }}
      />
    </>
  );
}
