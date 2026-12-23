// An answer drawn the way the view asks. Dashboards and the builder share it.
import { Link } from "@tanstack/react-router";
import { useMemo, type ReactNode } from "react";
import { BarsChart, seriesColour, type BarSeries } from "@/charts/bars-chart";
import type { ChartHandle } from "@/charts/chart";
import { DonutChart } from "@/charts/donut-chart";
import { slot } from "@/charts/theme";
import { TrendChart } from "@/charts/trend-chart";
import { rangeLabel } from "@/components/date-range";
import { DataTable, type Column } from "@/components/data-table";
import { MoneyAmount } from "@/components/money-amount";
import { cn } from "@/lib/utils";
import {
  axisValue,
  dimensionName,
  formatValue,
  isCount,
  linesOf,
  longPeriod,
  manyOf,
  measureName,
  rowsBehind,
  shortPeriod,
  type Line,
  type Measure,
  type Result,
  type SavedQuery,
  type Show,
} from "./words.ts";

/** A figure: money, or a number of transactions. */
export function Value({
  measure,
  value,
  size = "row",
}: {
  measure: Measure;
  value: number;
  size?: "row" | "figure" | "large" | "headline";
}) {
  if (!isCount(measure)) return <MoneyAmount cents={value} size={size} />;
  return (
    <span
      className={cn(
        "tabular whitespace-nowrap",
        {
          row: "font-semibold",
          figure: "text-figure",
          large: "text-figure-lg",
          headline:
            "text-[clamp(2.25rem,1.9rem+1.4vw,2.75rem)] leading-[1.1] font-semibold tracking-[-0.03em]",
        }[size],
      )}
    >
      {formatValue(measure)(value)}
    </span>
  );
}

/** "$40.00 more than Feb 1 – Feb 18, 2026" */
export function Change({ result }: { result: Result }) {
  const { previousRange, previousTotal, total, measure } = result;
  if (!previousRange || previousTotal === undefined) return null;
  const by = total - previousTotal;
  return (
    <p data-slot="change" className="tabular text-small text-ink-3">
      {by === 0
        ? "The same as "
        : `${formatValue(measure)(Math.abs(by))} ${by > 0 ? "more" : "less"} than `}
      {rangeLabel(previousRange)}
    </p>
  );
}

const EARLIER = "Before";

/** The series of a chart over time: one, a few with names, or then and now. */
export function seriesOf(result: Result): BarSeries[] {
  const { groups, groupBy, measure } = result;
  if (groupBy.length < 2) {
    const now = {
      name: measureName(measure),
      values: groups.map((g) => g.value),
    };
    return result.previousRange
      ? [
          now,
          {
            name: EARLIER,
            values: groups.map((g) => g.previous ?? 0),
            earlier: true,
          },
        ]
      : [now];
  }
  const id = (g: { key: string | null; other?: true }) =>
    g.other ? "other" : `key ${g.key}`;
  const totals = new Map<
    string,
    { name: string; sum: number; other: boolean }
  >();
  for (const group of groups)
    for (const g of group.groups!) {
      const known = totals.get(id(g)) ?? {
        name: g.label,
        sum: 0,
        other: !!g.other,
      };
      known.sum += Math.abs(g.value);
      totals.set(id(g), known);
    }
  return [...totals]
    .filter(([, t]) => t.sum > 0)
    .toSorted(
      ([, a], [, b]) => Number(a.other) - Number(b.other) || b.sum - a.sum,
    )
    .map(([key, { name }]) => ({
      name,
      values: groups.map(
        (group) => group.groups!.find((g) => id(g) === key)?.value ?? 0,
      ),
    }));
}

export function Legend({ series }: { series: BarSeries[] }) {
  if (series.length < 2) return null;
  return (
    <ul
      data-slot="legend"
      className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-small text-ink-2"
    >
      {series.map((s, i) => (
        <li key={i} className="flex min-w-0 items-center gap-1.5">
          <span
            data-swatch
            className="size-2.5 shrink-0 rounded-[3px]"
            style={{ background: `var(--chart-${seriesColour(series, i)})` }}
          />
          <span className="min-w-0 truncate">{s.name}</span>
        </li>
      ))}
    </ul>
  );
}

function Answer({ result, query }: { result: Result; query: SavedQuery }) {
  const { measure, groupBy, previousRange } = result;
  const lines = linesOf(result, "table");
  const nested = groupBy.length > 1;
  const value = (line: Line) => <Value measure={measure} value={line.value} />;
  const columns: Column<Line>[] = [
    {
      key: "name",
      header: groupBy.map(dimensionName).join(", "),
      cell: (line) => {
        const inner = nested && line.keys.length > 1;
        const behind = line.other
          ? undefined
          : rowsBehind(result, query, line.keys);
        const name = inner ? line.labels[1]! : line.labels[0]!;
        const look = cn(
          "block truncate",
          inner ? "pl-5 text-ink-2" : nested && "font-semibold",
        );
        return behind ? (
          <Link
            to="/transactions"
            search={behind}
            className={cn(look, "hover:underline")}
          >
            {name}
          </Link>
        ) : (
          <span className={look}>{name}</span>
        );
      },
      sort: nested ? undefined : (line) => line.keys[0] ?? line.labels[0]!,
    },
    {
      key: "value",
      header: measureName(measure),
      cell: value,
      numeric: true,
      sort: nested ? undefined : (line) => line.value,
    },
  ];
  if (previousRange)
    columns.push({
      key: "previous",
      header: EARLIER,
      cell: (line) => <Value measure={measure} value={line.previous ?? 0} />,
      numeric: true,
      sort: nested ? undefined : (line) => line.previous ?? 0,
    });
  return (
    <DataTable
      caption={`${measureName(measure)} by ${groupBy.map(dimensionName).join(" and ")}`}
      columns={columns}
      rows={lines}
      rowKey={(line) => `${line.other ? "other" : ""}${line.keys.join("|")}`}
    />
  );
}

/** Nothing in these dates, said at the height of what would be here. */
const nothing = (result: Result) =>
  result.total === 0 &&
  !result.previousTotal &&
  result.groups.every(
    (g) =>
      !g.value && !g.previous && !g.groups?.some((s) => s.value || s.previous),
  );

export function ViewChart({
  show,
  query,
  result,
  title,
  height = 280,
  handle,
}: {
  show: Show;
  query: SavedQuery;
  result: Result;
  /** Read out as what the chart is of. */
  title: string;
  height?: number;
  handle?: ChartHandle;
}): ReactNode {
  const { measure, groupBy, groups } = result;
  const [first] = groupBy;
  const series = useMemo(() => seriesOf(result), [result]);
  const format = useMemo(() => formatValue(measure), [measure]);
  const axis = useMemo(() => axisValue(measure), [measure]);
  const points = useMemo(
    () =>
      groups.map((g) => ({
        short: shortPeriod[first!]?.(g.key!) ?? g.label,
        long: longPeriod[first!]?.(g.key!) ?? g.label,
      })),
    [groups, first],
  );
  const slices = useMemo(
    () =>
      groups.map((g) => ({
        category: { id: g.other ? "rest" : (g.key ?? "none"), name: g.label },
        cents: g.value,
      })),
    [groups],
  );
  // A figure is drawn by whoever shows the total.
  if (show === "figure" || !first) return null;
  if (nothing(result))
    return (
      <div
        data-slot="nothing"
        className="flex flex-col items-center justify-center gap-1 rounded-control border border-dashed border-line-strong px-4 text-center"
        style={{ height: Math.min(height, 200) }}
      >
        <p className="text-heading">Nothing in these dates</p>
        <p className="max-w-[36ch] text-small text-ink-3">
          Try a longer time, or fewer filters.
        </p>
      </div>
    );
  const summary = `${title}: ${format(result.total)} in all.`;
  if (show === "table") return <Answer result={result} query={query} />;
  if (show === "donut")
    return (
      <DonutChart
        slices={slices}
        label={measureName(measure)}
        each={dimensionName(first)}
        many={manyOf(first)}
        format={format}
        figure={(value, size) => (
          <Value measure={measure} value={value} size={size} />
        )}
        handle={handle}
      />
    );
  if (show === "line")
    return (
      <TrendChart
        months={groups.map((g) => g.key!)}
        series={series.map((s) => ({
          name: s.name,
          cents: s.values,
          earlier: s.earlier,
        }))}
        summary={summary}
        height={height}
        step={dimensionName(first)}
        short={shortPeriod[first]}
        long={longPeriod[first]}
        format={(value) => (value === null ? "" : format(value))}
        axis={axis}
        handle={handle}
      />
    );
  return (
    <>
      <Legend series={series} />
      <BarsChart
        points={points}
        series={series}
        each={dimensionName(first)}
        lying={!shortPeriod[first]}
        summary={summary}
        height={height}
        format={format}
        axis={axis}
        handle={handle}
      />
    </>
  );
}

/** What a picture's legend says: each name with its colour. */
export function legendOf(
  show: Show,
  result: Result,
): { name: string; colour: ReturnType<typeof slot>; value?: string }[] {
  const format = formatValue(result.measure);
  if (show === "donut")
    return result.groups
      .filter((g) => g.value > 0)
      .map((g, i) => ({
        name: g.label,
        colour: slot(i),
        value: format(g.value),
      }));
  if (show === "bars" || show === "line") {
    const series = seriesOf(result);
    return series.map((s, i) => ({
      name: s.name,
      colour: seriesColour(series, i),
    }));
  }
  return [];
}
