import { useCallback } from "react";
import { monthAndYear, shortMonthName } from "@/lib/date";
import { compactMoney, formatMoney } from "@/lib/money";
import { Chart, type ChartHandle } from "./chart.tsx";
import { escapeHtml, fold, labelStep, slot, type ChartTheme } from "./theme.ts";

export interface TrendSeries {
  name: string;
  /** null where the balance was unknown: the line breaks there. */
  cents: (number | null)[];
  /** Points worked out rather than read: drawn dashed, with hollow dots. */
  estimated?: boolean[];
  /** The time before, to measure against: dashed and quiet. */
  earlier?: boolean;
}

/** Lines over months, or other steps of time, each named at its end. Colours follow the series order. */
export function TrendChart({
  months,
  series,
  summary,
  height = 260,
  fitValues = false,
  format = formatMoney,
  axis = compactMoney,
  empty = "Trends appear once there is spending to compare.",
  step: stepName = "Month",
  short = shortMonthName,
  long = monthAndYear,
  handle,
}: {
  /** What one point is, when it isn't a month, and how it is written. */
  step?: string;
  short?: (key: string) => string;
  long?: (key: string) => string;
  handle?: ChartHandle;
  axis?: (cents: number) => string;
  /** Said when there is nothing to draw. */
  empty?: string;
  /** How an amount is written, for money that isn't dollars. */
  format?: (cents: number | null) => string;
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
      const step = labelStep(
        months.length,
        width - room - 40,
        short === shortMonthName ? undefined : 52,
      );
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
              `<b>${long(months[i]!)}</b>`,
              ...lines.map(
                (s) =>
                  `${escapeHtml(s.name)} ${format(s.cents[i] ?? null)}${s.estimated?.[i] ? " (estimated)" : ""}`,
              ),
            ].join("<br>");
          },
        },
        xAxis: {
          type: "category",
          data: months.map(short),
          boundaryGap: false,
          axisLine: { lineStyle: { color: t.line } },
          axisTick: { show: false },
          axisLabel: {
            ...t.axisText,
            alignMinLabel: "left",
            alignMaxLabel: "right",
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
            formatter: (v: number) => axis(Math.round(v)),
          },
          splitLine: { lineStyle: { color: t.grid } },
        },
        series: lines.flatMap<object>((s, i) => {
          const line = {
            name: s.name,
            type: "line",
            data: s.cents,
            symbol: "circle",
            symbolSize: 8,
            // One month is a dot, not a line.
            showSymbol: months.length === 1,
            lineStyle: s.earlier
              ? { color: t.ink3, width: 1.5, type: [5, 5] }
              : { color: t.color(slot(i)), width: 2.5 },
            itemStyle: {
              color: s.earlier ? t.ink3 : t.color(slot(i)),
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
          };
          const guess = s.estimated;
          if (!guess?.some(Boolean)) return line;
          // A stretch is estimated if either of its ends is.
          const dashed = (at: number) => !!(guess[at] || guess[at + 1]);
          const last = s.cents.length - 1;
          const known = (at: number) =>
            !guess[at] &&
            ((at > 0 && !dashed(at - 1)) || (at < last && !dashed(at)));
          const estimate = (at: number) =>
            !!guess[at] ||
            (at > 0 && dashed(at - 1)) ||
            (at < last && dashed(at));
          const endsEstimated = !!guess[last];
          const endsAlone = !endsEstimated && !known(last);
          return [
            {
              ...line,
              z: 3,
              data: s.cents.map((v, at) => (known(at) ? v : null)),
              endLabel: {
                ...line.endLabel,
                show: !endsEstimated && !endsAlone,
              },
              // The newest reading stands out from the estimates before it.
              showSymbol: true,
              symbolSize: (_: unknown, p: { dataIndex: number }) =>
                p.dataIndex === last || months.length === 1 ? 8 : 0,
            },
            {
              ...line,
              z: 2,
              data: s.cents.map((v, at) => (estimate(at) ? v : null)),
              lineStyle: { ...line.lineStyle, type: [6, 5] },
              endLabel: { ...line.endLabel, show: endsEstimated },
              showSymbol: true,
              symbol: "emptyCircle",
              symbolSize: (_: unknown, p: { dataIndex: number }) =>
                guess[p.dataIndex] ? 7 : 0,
              itemStyle: { color: t.color(slot(i)), borderWidth: 1.5 },
            },
            // A known point alone between estimates still gets its dot.
            {
              ...line,
              z: 4,
              data: s.cents.map((v, at) => (guess[at] || known(at) ? null : v)),
              showSymbol: true,
              lineStyle: { width: 0 },
              endLabel: { ...line.endLabel, show: endsAlone },
            },
          ];
        }),
      };
    },
    [months, lines, fitValues, format, axis, short, long],
  );
  return (
    <Chart
      kind="trend"
      handle={handle}
      empty={months.length === 0 || series.length === 0 ? empty : undefined}
      height={height}
      summary={summary}
      option={option}
      data={{
        columns: [stepName, ...lines.map((s) => s.name)],
        rows: months.map((month, i) => [
          long(month),
          ...lines.map(
            (s) =>
              format(s.cents[i] ?? null) +
              (s.estimated?.[i] ? " (estimated)" : ""),
          ),
        ]),
      }}
    />
  );
}
