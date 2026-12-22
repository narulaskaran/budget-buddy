import { useState } from "react";
import { inOut, trends, TODAY } from "@/sample/data";
import { notify } from "@/components/ui/toast";
import { state, type Demo } from "../demo";
import { CashFlow } from "./view";
export default function Sample(d: Demo) {
  const series = trends.map((t) => ({ name: t.category.name, cents: t.cents }));
  const initial = {
    range: { from: "2025-10-01", to: TODAY },
    budget: false,
    excluded: false,
    chosen: series.map((s) => s.name),
  };
  const [options, set] = useState(initial);
  const months = inOut.map((m, i) =>
    d.example === "awkward" && i === 5
      ? { ...m, outCents: m.outCents + 2400000 }
      : m,
  );
  const income = months.reduce((sum, m) => sum + m.inCents, 0);
  const spent = months.reduce((sum, m) => sum + m.outCents, 0);
  const links = [
    { from: "Pay", to: "Home", cents: 1200000 },
    { from: "Pay", to: "Everyday", cents: Math.min(income, spent) - 1200000 },
    { from: "Home", to: "Rent", cents: 900000 },
    { from: "Home", to: "Utilities", cents: 300000 },
    { from: "Everyday", to: "Food", cents: 537000 },
    { from: "Everyday", to: "Other", cents: spent - 1737000 },
    spent > income
      ? { from: "Savings", to: "Everyday", cents: spent - income }
      : { from: "Pay", to: "Left", cents: income - spent },
  ];
  return (
    <CashFlow
      {...state(d)}
      today={TODAY}
      options={options}
      onChange={set}
      net={income - spent}
      delta={income - spent - 1720000}
      income={income}
      spent={spent}
      nodes={[...new Set(links.flatMap((l) => [l.from, l.to]))].map((name) => ({
        name,
        neutral: ["Pay", "Left", "Savings"].includes(name),
      }))}
      links={links}
      months={months}
      series={series}
      onPick={(name, l) => notify("Transactions · " + (l?.to ?? name))}
      onReset={() => set(initial)}
    />
  );
}
