import { useCallback, useMemo, type ReactNode } from "react";
import { shortDate } from "@/lib/date";
import { compactMoney, formatMoney } from "@/lib/money";
import { Chart } from "./chart.tsx";
import { slot, type ChartTheme } from "./theme.ts";

export interface PaceProps {
  /** YYYY-MM. */
  month: string;
  daysInMonth: number;
  /** Cumulative spending for this comparison, one entry per day so far. */
  spentCents: number[];
  /** The whole month's allowance for that spend; null when there is no pace. */
  allowanceCents: number | null;
  /** The pace each day, when the server has worked it out. */
  paceCents?: number[];
  /** What the dashed line is: "Even pace", or a usual month. */
  paceName?: string;
  /** Where the spend is heading by the last day: the dotted line. Say the
   * figure beside the chart; there is no room for a third name in it. */
  projectedCents?: number | null;
  height?: number;
  /** Said under the chart, beside the way to its table. */
  note?: ReactNode;
}

/** Floor, like the pace rule: the line never rounds up. */
export const paceOn = (allowance: number, day: number, days: number) =>
  Math.floor((Math.max(0, allowance) * day) / days);

const paceLine = ({ allowanceCents, daysInMonth, paceCents }: PaceProps) =>
  allowanceCents === null
    ? null
    : (paceCents ??
      Array.from({ length: daysInMonth }, (_, i) =>
        paceOn(allowanceCents, i + 1, daysInMonth),
      ));

export function paceSummary(props: PaceProps): string {
  const { spentCents } = props;
  const day = spentCents.length;
  const spent = spentCents[day - 1] ?? 0;
  const gap = spent - (paceLine(props)?.[day - 1] ?? 0);
  if (gap === 0) return "Right on pace";
  return `${formatMoney(Math.abs(gap))} ${gap > 0 ? "ahead of" : "under"} pace`;
}

/**
 * Where today's label goes so that it never meets the one naming the pace,
 * which sits at the right end: over the point, ending at it, or under it.
 */
export function todayLabel(
  width: number,
  today: number,
  days: number,
  spent: number,
  others: number[],
): { position: "top" | "bottom"; align: "center" | "right" } {
  const [mine, pace, axis] = [130, 175, 64];
  const plot = width - axis;
  const left = days > 1 ? (plot * (today - 1)) / (days - 1) : 0;
  const rest = plot - left;
  const align =
    left >= mine && rest < pace + mine / 2
      ? ("right" as const)
      : ("center" as const);
  const beside = rest - (align === "right" ? 8 : mine / 2) >= pace;
  const end = others[0];
  const level =
    end !== undefined &&
    Math.abs(spent - end) < 0.25 * Math.max(spent, ...others);
  return { position: level && !beside ? "bottom" : "top", align };
}

/** What you've spent against an even path through the month. */
export function PaceChart(props: PaceProps) {
  const {
    month,
    daysInMonth,
    spentCents,
    allowanceCents,
    paceCents,
    height,
    paceName = "Even pace",
    projectedCents = null,
  } = props;
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const today = spentCents.length;
  const date = (day: number) => `${month}-${String(day).padStart(2, "0")}`;

  const pace = useMemo(
    () =>
      paceLine({ month, daysInMonth, spentCents, allowanceCents, paceCents }),
    [month, daysInMonth, spentCents, allowanceCents, paceCents],
  );

  // Straight from today's spend to the last day's.
  const heading = useMemo(() => {
    const from = spentCents[today - 1];
    if (projectedCents === null || from === undefined || today >= daysInMonth)
      return null;
    return Array.from({ length: daysInMonth }, (_, i) =>
      i + 1 < today
        ? null
        : from +
          Math.round(
            ((projectedCents - from) * (i + 1 - today)) / (daysInMonth - today),
          ),
    );
  }, [projectedCents, spentCents, today, daysInMonth]);

  const option = useCallback(
    (t: ChartTheme, width: number) => {
      const narrow = width < 420;
      const label = todayLabel(
        width,
        today,
        daysInMonth,
        spentCents[today - 1] ?? 0,
        allowanceCents === null ? [] : [allowanceCents, projectedCents ?? 0],
      );
      return {
        ...t.base,
        grid: {
          left: 4,
          right: narrow ? 12 : 16,
          top: 28,
          bottom: 4,
          containLabel: true,
        },
        tooltip: {
          ...t.tooltip,
          trigger: "axis",
          axisPointer: { type: "line", lineStyle: { color: t.ink3, width: 1 } },
          formatter: (items: { dataIndex: number }[]) => {
            const i = items[0]!.dataIndex;
            const spent = spentCents[i];
            return [
              `<b>${shortDate(date(i + 1))}</b>`,
              spent !== undefined
                ? `Spent ${formatMoney(spent)}`
                : heading
                  ? `Heading for ${formatMoney(heading[i]!)}`
                  : "Still to come",
              ...(pace ? [`${paceName} ${formatMoney(pace[i]!)}`] : []),
            ].join("<br>");
          },
        },
        xAxis: {
          type: "category",
          data: days,
          boundaryGap: false,
          axisLine: { lineStyle: { color: t.line } },
          axisTick: { show: false },
          axisLabel: {
            ...t.axisText,
            interval: (i: number) =>
              i === 0 ||
              i === daysInMonth - 1 ||
              (!narrow && (i + 1) % 7 === 0 && i < daysInMonth - 5),
            formatter: (value: string) => shortDate(date(Number(value))),
            showMaxLabel: true,
            showMinLabel: true,
            alignMinLabel: "left",
            alignMaxLabel: "right",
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
          pace && {
            name: paceName,
            type: "line",
            data: pace,
            symbol: "none",
            lineStyle: { color: t.ink3, width: 1.5, type: [5, 4] },
            emphasis: { disabled: true },
            endLabel: {
              show: true,
              formatter: `${paceName} ${formatMoney(allowanceCents ?? 0, "balance", "auto")}`,
              color: t.ink2,
              fontFamily: t.font,
              fontSize: 12,
              align: "right",
              verticalAlign: "bottom",
              // Clear of the line it names, and legible over the dotted one.
              offset: [0, -10],
              textBorderColor: t.surface,
              textBorderWidth: 4,
            },
          },
          heading && {
            name: "Heading for",
            type: "line",
            data: heading.map((cents, i) =>
              i < daysInMonth - 1
                ? cents
                : { value: cents, symbol: "circle", symbolSize: 10 },
            ),
            symbol: "none",
            showAllSymbol: true,
            itemStyle: {
              color: t.surface,
              borderColor: t.accent,
              borderWidth: 2.25,
              borderType: "solid",
            },
            lineStyle: {
              color: t.accent,
              width: 2.75,
              type: [0.1, 6],
              cap: "round",
            },
            emphasis: { disabled: true },
            z: 2,
          },
          {
            name: "Spent",
            type: "line",
            data: days.map((d) => {
              const cents = spentCents[d - 1];
              if (cents === undefined) return null;
              if (d !== today) return cents;
              return {
                value: cents,
                symbol: "circle",
                symbolSize: 13,
                itemStyle: {
                  color: t.coin,
                  borderColor: t.ink,
                  borderWidth: 2,
                },
                label: {
                  show: true,
                  ...label,
                  distance: 10,
                  formatter: `Today ${formatMoney(cents, "balance", "auto")}`,
                  color: t.ink,
                  fontFamily: t.font,
                  fontWeight: 600,
                  fontSize: 13,
                  textBorderColor: t.surface,
                  textBorderWidth: 4,
                },
              };
            }),
            symbol: "none",
            showSymbol: true,
            showAllSymbol: true,
            lineStyle: {
              color: t.color(slot(0)),
              width: 2.75,
              cap: "round",
              join: "round",
            },
            itemStyle: { color: t.color(slot(0)) },
            areaStyle: { color: t.color(slot(0)), opacity: 0.12 },
            z: 3,
          },
        ].filter(Boolean),
      };
    },
    [
      month,
      daysInMonth,
      spentCents,
      allowanceCents,
      pace,
      paceName,
      heading,
      projectedCents,
    ],
  );

  return (
    <Chart
      kind="pace"
      empty={
        today === 0
          ? "Your spending pace appears after the month’s first day."
          : undefined
      }
      height={height}
      note={props.note}
      option={option}
      summary={
        today === 0
          ? "Spending pace: nothing yet this month."
          : `Spending this month through ${shortDate(date(today))}: ${formatMoney(spentCents[today - 1] ?? 0)}${allowanceCents === null ? "" : `, ${paceSummary(props)} of ${formatMoney(allowanceCents, "balance", "auto")} for the month`}.${heading ? ` Heading for ${formatMoney(projectedCents!, "balance", "auto")} by the end of it.` : ""}`
      }
      data={{
        columns: ["Day", "Spent so far", ...(pace ? [paceName] : [])],
        rows: spentCents.map((cents, i) => [
          shortDate(date(i + 1)),
          formatMoney(cents),
          ...(pace ? [formatMoney(pace[i]!)] : []),
        ]),
      }}
    />
  );
}
