import { useCallback } from "react";
import { compactMoney, formatMoney } from "@/lib/money";
import { Chart, type ChartHandle } from "./chart.tsx";
import { escapeHtml, labelStep, slot, type ChartTheme } from "./theme.ts";

export interface BarSeries {
  name: string;
  values: number[];
  /** The time before, to measure against: quiet, and beside the bar. */
  earlier?: boolean;
}
export interface BarPoint {
  short: string;
  long: string;
}

/** What a series is painted in, in the order given. */
export const seriesColour = (series: BarSeries[], index: number) =>
  series[index]!.earlier ? "other" : slot(index);

const HORIZONTAL_ROW = 34;

/**
 * Bars over time stand up, and stack when there are several series. Bars by
 * name lie down, so that long names fit, with the amount at each end.
 */
export function BarsChart({
  points,
  series,
  each,
  summary,
  lying = false,
  height = 260,
  format = formatMoney,
  axis = compactMoney,
  empty = "Bars appear once there is something to compare.",
  handle,
}: {
  points: BarPoint[];
  /** At most eight. */
  series: BarSeries[];
  /** What one point is: "Category". */
  each: string;
  summary: string;
  lying?: boolean;
  height?: number;
  format?: (value: number) => string;
  axis?: (value: number) => string;
  empty?: string;
  handle?: ChartHandle;
}) {
  const beside = series.some((s) => s.earlier);
  const stacked = series.length > 1 && !beside;
  const option = useCallback(
    (t: ChartTheme, width: number) => {
      const names = {
        type: "category",
        data: points.map((p) => p.short),
        axisLine: { lineStyle: { color: t.line } },
        axisTick: { show: false },
      };
      const step = labelStep(points.length, width - 48, 52);
      const values = {
        type: "value",
        splitNumber: lying ? 2 : 3,
        axisLabel: {
          ...t.axisText,
          show: !lying,
          formatter: (v: number) => axis(Math.round(v)),
        },
        splitLine: { show: !lying, lineStyle: { color: t.grid } },
      };
      // The amount follows the longer of two bars, to clear them both.
      const named = (index: number, i: number) => {
        const longest = Math.max(...series.map((s) => s.values[i]!));
        return series.findIndex((s) => s.values[i] === longest) === index;
      };
      const room = width < 420 ? Math.min(104, width * 0.34) : 168;
      return {
        ...t.base,
        grid: {
          left: 4,
          // The amounts sit past the ends of the bars.
          right: lying ? (width < 240 ? 72 : 84) : 4,
          top: lying ? 0 : 12,
          bottom: lying ? 0 : 4,
          containLabel: true,
        },
        tooltip: {
          ...t.tooltip,
          trigger: "axis",
          axisPointer: {
            type: "shadow",
            shadowStyle: { color: t.line, opacity: 0.4 },
          },
          formatter: (items: { dataIndex: number }[]) => {
            const i = items[0]!.dataIndex;
            const lines = series.filter((s) => !stacked || s.values[i]);
            return [
              `<b>${escapeHtml(points[i]!.long)}</b>`,
              ...lines.map(
                (s) => `${escapeHtml(s.name)} ${format(s.values[i]!)}`,
              ),
            ].join("<br>");
          },
        },
        ...(lying
          ? {
              xAxis: values,
              yAxis: {
                ...names,
                inverse: true,
                axisLine: { show: false },
                axisLabel: {
                  ...t.axisText,
                  color: t.ink2,
                  fontSize: 13,
                  width: room,
                  overflow: "truncate",
                },
              },
            }
          : {
              xAxis: {
                ...names,
                axisLabel: {
                  ...t.axisText,
                  interval: (i: number) => (points.length - 1 - i) % step === 0,
                },
              },
              yAxis: values,
            }),
        // Read from the bottom up, a stack starts with its largest part.
        series: series.map((s, index) => ({
          name: s.name,
          type: "bar",
          stack: stacked ? "all" : undefined,
          barMaxWidth: lying ? (beside ? 9 : 16) : beside ? 14 : 24,
          barGap: "20%",
          data: s.values.map((value, i) => ({
            value,
            label: { show: lying && named(index, i) },
            itemStyle: stacked
              ? undefined
              : {
                  borderRadius: lying
                    ? value < 0
                      ? [4, 0, 0, 4]
                      : [0, 4, 4, 0]
                    : value < 0
                      ? [0, 0, 4, 4]
                      : [4, 4, 0, 0],
                },
          })),
          itemStyle: {
            color: t.color(seriesColour(series, index)),
            ...(stacked && { borderColor: t.surface, borderWidth: 1 }),
          },
          emphasis: { disabled: true },
          label: {
            position: "right",
            // Level between the two bars, whichever of them it follows.
            offset: beside ? [0, s.earlier ? -5 : 5] : undefined,
            formatter: ({ dataIndex }: { dataIndex: number }) =>
              format(series[0]!.values[dataIndex]!),
            color: t.ink,
            fontFamily: t.font,
            fontSize: 13,
            fontWeight: 600,
          },
        })),
      };
    },
    [points, series, lying, stacked, beside, format, axis],
  );
  return (
    <Chart
      kind="bars"
      handle={handle}
      empty={points.length && series.length ? undefined : empty}
      height={
        lying
          ? Math.max(1, points.length) * (HORIZONTAL_ROW + (beside ? 6 : 0))
          : height
      }
      summary={summary}
      option={option}
      data={{
        columns: [each, ...series.map((s) => s.name)],
        rows: points.map((p, i) => [
          p.long,
          ...series.map((s) => format(s.values[i]!)),
        ]),
      }}
    />
  );
}
