import { useCallback } from "react";
import { formatMoney } from "@/lib/money";
import { Chart } from "./chart.tsx";
import { escapeHtml, slot, type ChartTheme } from "./theme.ts";

export interface FlowNode {
  name: string;
  /** What links call it, where names can repeat. */
  id?: string;
  /** The id of the node whose colour it shares: a category in its group. */
  within?: string;
  /** Not a category (income, what is left): drawn grey. */
  neutral?: boolean;
  /** Drawn under the rest, where its flow crosses nothing. */
  last?: boolean;
}
const idOf = (n: FlowNode) => n.id ?? n.name;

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
  /** The node's id, and the flow when that is what was chosen. */
  onPick?: (id: string, link?: FlowLink) => void;
  links: FlowLink[];
  summary: string;
  height?: number;
}) {
  const links = flows.filter((l) => l.cents > 0);
  const used = new Set(links.flatMap((l) => [l.from, l.to]));
  // Grey is only known to stay apart from the first colour, so it goes first.
  const nodes = [
    ...all.filter((n) => n.neutral && !n.last && used.has(idOf(n))),
    ...all.filter((n) => !n.neutral && used.has(idOf(n))),
    ...all.filter((n) => n.neutral && n.last && used.has(idOf(n))),
  ];
  const nameOf = (id: string) => nodes.find((n) => idOf(n) === id)?.name ?? id;
  const totalOf = useCallback(
    (id: string) => {
      const sum = (key: "from" | "to") =>
        links.reduce((n, l) => (l[key] === id ? n + l.cents : n), 0);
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
            `${n.name} ${formatMoney(totalOf(idOf(n)), "balance", "auto")}`
              .length,
        ),
      );
      const labelRoom = Math.min(width * 0.55, longest * 6.6 + 12);
      const coloured = nodes.filter((n) => !n.neutral && !n.within);
      const colourOf = (n: FlowNode) =>
        n.neutral
          ? t.color("other")
          : t.color(
              slot(
                coloured.findIndex((m) => idOf(m) === (n.within ?? idOf(n))),
              ),
            );
      return {
        ...t.base,
        tooltip: {
          ...t.tooltip,
          trigger: "item",
          formatter: (p: {
            dataType: string;
            name: string;
            data: {
              id: string;
              source: string;
              target: string;
              value: number;
            };
          }) =>
            p.dataType === "edge"
              ? `${escapeHtml(nameOf(p.data.source))} → ${escapeHtml(nameOf(p.data.target))}<br><b>${formatMoney(p.data.value)}</b>`
              : `${escapeHtml(p.name)}<br><b>${formatMoney(totalOf(p.data.id))}</b>`,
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
              id: idOf(n),
              name: n.name,
              itemStyle: {
                color: colourOf(n),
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
              // A name can lie over a flow, so it brings its own ground.
              textBorderColor: t.bg,
              textBorderWidth: 3,
              // One line each, so thin flows never stack their names.
              formatter: (p: { name: string; data: { id: string } }) =>
                `{n|${p.name}} {v|${formatMoney(totalOf(p.data.id), "balance", "auto")}}`,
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
      onPoint={(name, index, id) =>
        onPick?.(id ?? name, index === undefined ? undefined : links[index])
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
        rows: links.map((l) => [
          `${nameOf(l.from)} → ${nameOf(l.to)}`,
          formatMoney(l.cents),
        ]),
      }}
    />
  );
}
