import { useCallback, type ReactNode } from "react";
import { MoneyAmount } from "@/components/money-amount";
import { formatMoney, UNKNOWN } from "@/lib/money";
import type { Category } from "@/types";
import { Chart, type ChartHandle } from "./chart.tsx";
import { escapeHtml, fold, SLOTS, slot, type ChartTheme } from "./theme.ts";

export interface Slice {
  category: Pick<Category, "id" | "name">;
  cents: number;
}

/**
 * Part of a whole, with the list beside it doing the labelling. Colours follow
 * the order of the slices. Refunds can leave a category at or below zero: it is
 * listed, but has no part of the ring.
 */
export function DonutChart({
  slices,
  label,
  each = "Category",
  many = "categories",
  format = formatMoney,
  figure = (cents, size) => <MoneyAmount cents={cents} size={size} />,
  handle,
}: {
  slices: Slice[];
  label: string;
  /** What one slice is, and several, when they aren't categories. */
  each?: string;
  many?: string;
  /** How a value is written and shown, when it isn't money. */
  format?: (value: number) => string;
  figure?: (value: number, size: "figure" | "row") => ReactNode;
  handle?: ChartHandle;
}) {
  const positive = slices.filter((s) => s.cents > 0);
  const parts = fold(positive, (rest) => ({
    category: { id: "other", name: "Other" },
    cents: rest.reduce((sum, s) => sum + s.cents, 0),
  }));
  const colour = (index: number) =>
    positive.length > SLOTS && index === SLOTS - 1 ? "other" : slot(index);
  const listed = [
    ...parts.map((s, i) => ({ ...s, colour: colour(i) })),
    ...slices
      .filter((s) => s.cents <= 0)
      .map((s) => ({ ...s, colour: undefined })),
  ];
  const total = slices.reduce((sum, s) => sum + s.cents, 0);
  const whole = positive.reduce((sum, s) => sum + s.cents, 0);
  const share = (cents: number) =>
    cents > 0 && whole > 0 ? `${Math.round((cents / whole) * 100)}%` : UNKNOWN;
  const option = useCallback(
    (t: ChartTheme) => ({
      ...t.base,
      tooltip: {
        ...t.tooltip,
        trigger: "item",
        formatter: ({ dataIndex }: { dataIndex: number }) => {
          const s = parts[dataIndex]!;
          return `<b>${escapeHtml(s.category.name)}</b><br>${format(s.cents)}`;
        },
      },
      series: [
        {
          type: "pie",
          radius: ["68%", "94%"],
          padAngle: parts.length > 1 ? 1.5 : 0,
          itemStyle: { borderRadius: 5 },
          label: { show: false },
          data: parts.map((s, i) => ({
            name: s.category.name,
            value: s.cents,
            itemStyle: { color: t.color(colour(i)) },
          })),
        },
      ],
    }),
    [slices, format],
  );
  return (
    <div className="@container">
      <div className="flex flex-col items-center gap-4 @xl:flex-row">
        <Chart
          kind="donut"
          handle={handle}
          empty={
            whole > 0
              ? undefined
              : "Where the money went appears with the first purchase."
          }
          listed
          height={208}
          className={whole > 0 ? "w-52 shrink-0" : "w-full"}
          option={option}
          summary={`${label}: ${format(total)} across ${slices.length} ${many}.`}
          data={{
            columns: [each, "Amount", "Share"],
            rows: listed.map((s) => [
              s.category.name,
              format(s.cents),
              share(s.cents),
            ]),
          }}
        >
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            {figure(total, "figure")}
            <span className="text-micro text-ink-3">{label}</span>
          </div>
        </Chart>
        {listed.length > 0 && (
          <ul className="w-full min-w-0 flex-1">
            {listed.map((s) => (
              <li
                key={s.category.id}
                className="flex items-center gap-2.5 border-b border-line py-2 last:border-0"
              >
                <span
                  aria-hidden="true"
                  data-swatch={s.colour}
                  className="size-2.5 shrink-0 rounded-[3px]"
                  style={
                    s.colour
                      ? { background: `var(--chart-${s.colour})` }
                      : undefined
                  }
                />
                <span className="min-w-0 flex-1 truncate">
                  {s.category.name}
                </span>
                {figure(s.cents, "row")}
                <span className="tabular w-10 text-right text-small text-ink-3">
                  {share(s.cents)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
