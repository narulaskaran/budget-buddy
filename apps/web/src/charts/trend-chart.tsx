import { useCallback } from "react";
import { monthAndYear, shortMonthName } from "@/lib/date";
import { compactMoney, formatMoney } from "@/lib/money";
import { Chart } from "./chart.tsx";
import { escapeHtml, fold, labelStep, slot, type ChartTheme } from "./theme.ts";

export interface TrendSeries {
  name: string;
  cents: number[];
}

/** Lines over months, each named at its end. Colours follow the series order. */
export function TrendChart({
  months,
  series,
  summary,
  height = 260,
  fitValues = false,
}: {
  months: string[];
  series: TrendSeries[];
  summary: string;
  height?: number;
  fitValues?: boolean;
}) {
  const lines = fold(series, (rest) => ({
    name: "Other",
    cents: months.map((_, i) =>
      rest.reduce((sum, s) => sum + (s.cents[i] ?? 0), 0),
    ),
  }));
  const option = useCallback(
    (t: ChartTheme, width: number) => {
      const room = width < 420 ? 80 : 104;
      const step = labelStep(months.length, width - room - 40);
      return {
        ...t.base,
        grid: {
          left: 4,
          right: room,
          top: 16,
          bottom: 4,
          containLabel: true,
        },
        tooltip: {
          ...t.tooltip,
          trigger: "axis",
          axisPointer: { type: "line", lineStyle: { color: t.ink3, width: 1 } },
          formatter: (items: { dataIndex: number }[]) => {
            const i = items[0]!.dataIndex;
            return [
              `<b>${monthAndYear(months[i]!)}</b>`,
              ...lines.map(
                (s) =>
                  `${escapeHtml(s.name)} ${formatMoney(s.cents[i] ?? null)}`,
              ),
            ].join("<br>");
          },
        },
        xAxis: {
          type: "category",
          data: months.map(shortMonthName),
          boundaryGap: false,
          axisLine: { lineStyle: { color: t.line } },
          axisTick: { show: false },
          axisLabel: {
            ...t.axisText,
            alignMinLabel: "left",
            // Counted back from the newest month, which is always named.
            interval: (i: number) => (months.length - 1 - i) % step === 0,
          },
        },
        yAxis: {
          type: "value",
          scale: fitValues,
          splitNumber: 3,
          axisLabel: {
            ...t.axisText,
            formatter: (v: number) => compactMoney(Math.round(v)),
          },
          splitLine: { lineStyle: { color: t.grid } },
        },
        series: lines.map((s, i) => ({
          name: s.name,
          type: "line",
          data: s.cents,
          symbol: "circle",
          symbolSize: 8,
          // One month is a dot, not a line.
          showSymbol: months.length === 1,
          lineStyle: { color: t.color(slot(i)), width: 2.5 },
          itemStyle: {
            color: t.color(slot(i)),
            borderColor: t.surface,
            borderWidth: 2,
          },
          endLabel: {
            show: true,
            formatter: "{a}",
            color: t.ink2,
            fontFamily: t.font,
            fontSize: 12,
            distance: 8,
            width: width < 420 ? 72 : 96,
            overflow: "break",
            lineHeight: 15,
          },
          labelLayout: { moveOverlap: "shiftY" },
          emphasis: { focus: "series" },
        })),
      };
    },
    [months, lines, fitValues],
  );
  return (
    <Chart
      kind="trend"
      empty={
        months.length === 0 || series.length === 0
          ? "Trends appear once there is spending to compare."
          : undefined
      }
      height={height}
      summary={summary}
      option={option}
      data={{
        columns: ["Month", ...lines.map((s) => s.name)],
        rows: months.map((month, i) => [
          monthAndYear(month),
          ...lines.map((s) => formatMoney(s.cents[i] ?? null)),
        ]),
      }}
    />
  );
}
