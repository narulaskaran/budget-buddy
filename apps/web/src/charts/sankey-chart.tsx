import { useCallback } from "react";
import { formatMoney } from "@/lib/money";
import type { ChartColor } from "@/types";
import { Chart } from "./chart.tsx";
import { escapeHtml, type ChartTheme } from "./theme.ts";

export interface FlowNode {
  name: string;
  color: ChartColor;
}
export interface FlowLink {
  from: string;
  to: string;
  cents: number;
}

/** Where the money came from and where it went. */
export function SankeyChart({
  nodes,
  links,
  summary,
  height = 340,
}: {
  nodes: FlowNode[];
  links: FlowLink[];
  summary: string;
  height?: number;
}) {
  const totalOf = useCallback(
    (name: string) => {
      const sum = (key: "from" | "to") =>
        links.reduce((n, l) => (l[key] === name ? n + l.cents : n), 0);
      return Math.max(sum("from"), sum("to"));
    },
    [links],
  );
  const option = useCallback(
    (t: ChartTheme, width: number) => {
      const narrow = width < 480;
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
              ? `${escapeHtml(p.data.source)} → ${escapeHtml(p.data.target)}<br><b>${formatMoney(Math.round(p.data.value * 100))}</b>`
              : `${escapeHtml(p.name)}<br><b>${formatMoney(totalOf(p.name))}</b>`,
        },
        series: [
          {
            type: "sankey",
            left: 2,
            right: narrow ? 108 : 150,
            top: 8,
            bottom: 8,
            nodeWidth: 12,
            nodeGap: narrow ? 12 : 16,
            draggable: false,
            emphasis: { focus: "adjacency" },
            data: nodes.map((n) => ({
              name: n.name,
              itemStyle: {
                color: n.color === "other" ? t.ink3 : t.color(n.color),
                borderWidth: 0,
                borderRadius: 3,
              },
            })),
            links: links.map((l) => ({
              source: l.from,
              target: l.to,
              value: l.cents / 100,
            })),
            lineStyle: { color: "target", opacity: 0.32, curveness: 0.5 },
            label: {
              color: t.ink,
              fontFamily: t.font,
              fontSize: 12,
              lineHeight: 15,
              formatter: (p: { name: string }) =>
                `{n|${p.name}}\n{v|${formatMoney(totalOf(p.name), "balance", "auto")}}`,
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
    [nodes, links, totalOf],
  );
  return (
    <Chart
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
