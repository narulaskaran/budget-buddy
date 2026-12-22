import { useCallback } from "react";
import { monthAndYear, shortMonthName } from "@/lib/date";
import { compactMoney, formatMoney } from "@/lib/money";
import type { ChartColor } from "@/types";
import { Chart } from "./chart.tsx";
import { escapeHtml, type ChartTheme } from "./theme.ts";

export interface TrendSeries {
  name: string;
  color: ChartColor;
  cents: number[];
}

/** Lines over months, each named at its end. */
export function TrendChart({
  months,
  series,
  summary,
  height = 260,
}: {
  months: string[];
  series: TrendSeries[];
  summary: string;
  height?: number;
}) {
  const option = useCallback(
    (t: ChartTheme, width: number) => ({
      ...t.base,
      grid: {
        left: 4,
        right: width < 420 ? 80 : 104,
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
            ...series.map(
              (s) => `${escapeHtml(s.name)} ${formatMoney(s.cents[i]!)}`,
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
        axisLabel: { ...t.axisText, alignMinLabel: "left" },
      },
      yAxis: {
        type: "value",
        splitNumber: 3,
        axisLabel: {
          ...t.axisText,
          formatter: (v: number) => compactMoney(v * 100),
        },
        splitLine: { lineStyle: { color: t.grid } },
      },
      series: series.map((s) => ({
        name: s.name,
        type: "line",
        data: s.cents.map((c) => c / 100),
        symbol: "circle",
        symbolSize: 8,
        showSymbol: false,
        lineStyle: { color: t.color(s.color), width: 2.5 },
        itemStyle: {
          color: t.color(s.color),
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
    }),
    [months, series],
  );
  return (
    <Chart
      height={height}
      summary={summary}
      option={option}
      data={{
        columns: ["Month", ...series.map((s) => s.name)],
        rows: months.map((month, i) => [
          monthAndYear(month),
          ...series.map((s) => formatMoney(s.cents[i]!)),
        ]),
      }}
    />
  );
}
