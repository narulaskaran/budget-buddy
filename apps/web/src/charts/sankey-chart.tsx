import { useCallback } from "react";
import { formatMoney } from "@/lib/money";
import { Chart } from "./chart.tsx";
import { escapeHtml, slot, type ChartTheme } from "./theme.ts";

export interface FlowNode {
  name: string;
  /** Not a category (income, what is left): drawn grey. */
  neutral?: boolean;
}
export interface FlowLink {
  from: string;
  to: string;
  cents: number;
}

/**
 * Where the money came from and where it went. Categories take palette colours
 * in the order given; grey nodes are drawn above them.
 */
export function SankeyChart({
  nodes: all,
  onPick,
  links: flows,
  summary,
  height = 340,
}: {
  nodes: FlowNode[];
  onPick?: (name: string, link?: FlowLink) => void;
  links: FlowLink[];
  summary: string;
  height?: number;
}) {
  const links = flows.filter((l) => l.cents > 0);
  const used = new Set(links.flatMap((l) => [l.from, l.to]));
  // Grey is only known to stay apart from the first colour, so it goes first.
  const nodes = [
    ...all.filter((n) => n.neutral && used.has(n.name)),
    ...all.filter((n) => !n.neutral && used.has(n.name)),
  ];
  const totalOf = useCallback(
    (name: string) => {
      const sum = (key: "from" | "to") =>
        links.reduce((n, l) => (l[key] === name ? n + l.cents : n), 0);
      return Math.max(sum("from"), sum("to"));
    },
    [flows],
  );
  const option = useCallback(
    (t: ChartTheme, width: number) => {
      const narrow = width < 480;
      // Room on the right for the longest name and amount, within reason.
      const longest = Math.max(
        ...nodes.map(
          (n) =>
            `${n.name} ${formatMoney(totalOf(n.name), "balance", "auto")}`
              .length,
        ),
      );
      const labelRoom = Math.min(width * 0.55, longest * 6.6 + 12);
      return {
        ...t.base,
        tooltip: {
          ...t.tooltip,
          trigger: "item",
          formatter: (p: {
            dataType: string;
            name: string;
            data: { source: string; target: string; value: number };
          }) =>
            p.dataType === "edge"
              ? `${escapeHtml(p.data.source)} → ${escapeHtml(p.data.target)}<br><b>${formatMoney(p.data.value)}</b>`
              : `${escapeHtml(p.name)}<br><b>${formatMoney(totalOf(p.name))}</b>`,
        },
        series: [
          {
            type: "sankey",
            left: 2,
            right: labelRoom,
            top: 8,
            bottom: 8,
            nodeWidth: 12,
            nodeGap: narrow ? 18 : 20,
            draggable: false,
            emphasis: { focus: "adjacency" },
            // Keep the order given: it decides which colours are neighbours.
            layoutIterations: 0,
            data: nodes.map((n) => ({
              name: n.name,
              itemStyle: {
                color: n.neutral
                  ? t.color("other")
                  : t.color(slot(nodes.filter((m) => !m.neutral).indexOf(n))),
                borderWidth: 0,
                borderRadius: 3,
              },
            })),
            links: links.map((l) => ({
              source: l.from,
              target: l.to,
              value: l.cents,
            })),
            lineStyle: { color: "target", opacity: 0.42, curveness: 0.5 },
            label: {
              color: t.ink,
              fontFamily: t.font,
              fontSize: 12,
              // One line each, so thin flows never stack their names.
              formatter: (p: { name: string }) =>
                `{n|${p.name}} {v|${formatMoney(totalOf(p.name), "balance", "auto")}}`,
              rich: {
                n: {
                  color: t.ink,
                  fontSize: 12,
                  fontFamily: t.font,
                  fontWeight: 600,
                },
                v: { color: t.ink2, fontSize: 12, fontFamily: t.font },
              },
            },
          },
        ],
      };
    },
    [all, flows, totalOf],
  );
  return (
    <Chart
      kind="sankey"
      onPoint={(name, index) =>
        onPick?.(name, index === undefined ? undefined : links[index])
      }
      empty={
        links.length === 0
          ? "Cash flow appears once money has moved."
          : undefined
      }
      height={height}
      summary={summary}
      option={option}
      data={{
        columns: ["From and to", "Amount"],
        rows: links.map((l) => [`${l.from} → ${l.to}`, formatMoney(l.cents)]),
      }}
    />
  );
}
