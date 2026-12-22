import { useCallback } from "react";
import { monthAndYear, shortMonthName } from "@/lib/date";
import { compactMoney, formatMoney } from "@/lib/money";
import { Chart } from "./chart.tsx";
import { labelStep, slot, type ChartTheme } from "./theme.ts";

export interface InOut {
  month: string;
  inCents: number;
  outCents: number;
}

/** Money in against money out, month by month. */
export function InOutChart({
  months,
  height = 240,
}: {
  months: InOut[];
  height?: number;
}) {
  const option = useCallback(
    (t: ChartTheme, width: number) => {
      const bar = (name: string, color: string, values: number[]) => ({
        name,
        type: "bar",
        data: values,
        barMaxWidth: width < 420 ? 14 : 22,
        barGap: "12%",
        itemStyle: { color, borderRadius: [4, 4, 0, 0] },
        emphasis: { disabled: true },
      });
      const step = labelStep(months.length, width - 48);
      return {
        ...t.base,
        grid: { left: 4, right: 4, top: 12, bottom: 4, containLabel: true },
        tooltip: {
          ...t.tooltip,
          trigger: "axis",
          axisPointer: {
            type: "shadow",
            shadowStyle: { color: t.line, opacity: 0.4 },
          },
          formatter: (items: { dataIndex: number }[]) => {
            const m = months[items[0]!.dataIndex]!;
            return [
              `<b>${monthAndYear(m.month)}</b>`,
              `In ${formatMoney(m.inCents)}`,
              `Out ${formatMoney(m.outCents)}`,
              `Net ${formatMoney(m.inCents - m.outCents, "delta")}`,
            ].join("<br>");
          },
        },
        xAxis: {
          type: "category",
          data: months.map((m) => shortMonthName(m.month)),
          axisLine: { lineStyle: { color: t.line } },
          axisTick: { show: false },
          axisLabel: {
            ...t.axisText,
            interval: (i: number) => (months.length - 1 - i) % step === 0,
          },
        },
        yAxis: {
          type: "value",
          splitNumber: 3,
          axisLabel: {
            ...t.axisText,
            formatter: (v: number) => compactMoney(Math.round(v)),
          },
          splitLine: { lineStyle: { color: t.grid } },
        },
        series: [
          bar(
            "In",
            t.color(slot(0)),
            months.map((m) => m.inCents),
          ),
          bar(
            "Out",
            t.color(slot(1)),
            months.map((m) => m.outCents),
          ),
        ],
      };
    },
    [months],
  );
  const last = months[months.length - 1];
  return (
    <div>
      {last && (
        <p className="mb-1 flex gap-4 text-small text-ink-2">
          {[
            ["bg-chart-1", "Money in"],
            ["bg-chart-2", "Money out"],
          ].map(([swatch, label]) => (
            <span key={label} className="inline-flex items-center gap-1.5">
              <span
                data-swatch
                className={`size-2.5 rounded-[3px] ${swatch}`}
              />
              {label}
            </span>
          ))}
        </p>
      )}
      <Chart
        kind="in-out"
        empty={
          last
            ? undefined
            : "Money in and out appears after the first month of transactions."
        }
        height={height}
        option={option}
        summary={
          last
            ? `Money in and out over ${months.length} months. In ${monthAndYear(last.month)}: ${formatMoney(last.inCents)} in, ${formatMoney(last.outCents)} out.`
            : "Money in and out: nothing yet."
        }
        data={{
          columns: ["Month", "In", "Out", "Net"],
          rows: months.map((m) => [
            monthAndYear(m.month),
            formatMoney(m.inCents),
            formatMoney(m.outCents),
            formatMoney(m.inCents - m.outCents, "delta"),
          ]),
        }}
      />
    </div>
  );
}
