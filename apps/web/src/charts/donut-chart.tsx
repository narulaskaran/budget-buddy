import { useCallback } from "react";
import { MoneyAmount } from "@/components/money-amount";
import { formatMoney } from "@/lib/money";
import type { Category } from "@/types";
import { Chart } from "./chart.tsx";
import { escapeHtml, type ChartTheme } from "./theme.ts";

export interface Slice {
  category: Category;
  cents: number;
}

/** Part of a whole, with the list beside it doing the labelling. */
export function DonutChart({
  slices,
  label,
}: {
  slices: Slice[];
  label: string;
}) {
  const total = slices.reduce((sum, s) => sum + s.cents, 0);
  const share = (cents: number) => `${Math.round((cents / total) * 100)}%`;
  const option = useCallback(
    (t: ChartTheme) => ({
      ...t.base,
      tooltip: {
        ...t.tooltip,
        trigger: "item",
        formatter: ({ dataIndex }: { dataIndex: number }) => {
          const s = slices[dataIndex]!;
          return `<b>${escapeHtml(s.category.name)}</b><br>${formatMoney(s.cents)}`;
        },
      },
      series: [
        {
          type: "pie",
          radius: ["68%", "94%"],
          padAngle: 1.5,
          itemStyle: { borderRadius: 5 },
          label: { show: false },
          data: slices.map((s) => ({
            name: s.category.name,
            value: s.cents / 100,
            itemStyle: { color: t.color(s.category.color) },
          })),
        },
      ],
    }),
    [slices],
  );
  return (
    <div className="@container">
      <div className="flex flex-col items-center gap-4 @xl:flex-row">
        <Chart
          listed
          height={208}
          className="w-52 shrink-0"
          option={option}
          summary={`${label}: ${formatMoney(total)} across ${slices.length} categories.`}
          data={{
            columns: ["Category", "Amount", "Share"],
            rows: slices.map((s) => [
              s.category.name,
              formatMoney(s.cents),
              share(s.cents),
            ]),
          }}
        >
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <MoneyAmount cents={total} size="figure" />
            <span className="text-micro text-ink-3">{label}</span>
          </div>
        </Chart>
        <ul className="w-full min-w-0 flex-1">
          {slices.map((s) => (
            <li
              key={s.category.id}
              className="flex items-center gap-2.5 border-b border-line py-2 last:border-0"
            >
              <span
                aria-hidden="true"
                className="size-2.5 shrink-0 rounded-[3px]"
                style={{ background: `var(--chart-${s.category.color})` }}
              />
              <span aria-hidden="true">{s.category.emoji}</span>
              <span className="min-w-0 flex-1 truncate">{s.category.name}</span>
              <MoneyAmount cents={s.cents} size="row" />
              <span className="tabular w-10 text-right text-small text-ink-3">
                {share(s.cents)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
