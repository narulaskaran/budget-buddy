// The one chart theme. Colours are read from the tokens in force, so charts
// follow light and dark without a second palette here.
import type { ChartColor } from "@/types";

export interface ChartTheme {
  ink: string;
  ink2: string;
  ink3: string;
  line: string;
  grid: string;
  surface: string;
  raised: string;
  accent: string;
  font: string;
  color: (slot: ChartColor) => string;
  /** Spread into every option. */
  base: Record<string, unknown>;
  tooltip: Record<string, unknown>;
  axisText: Record<string, unknown>;
}

export function readChartTheme(): ChartTheme {
  const style = getComputedStyle(document.documentElement);
  const get = (name: string) => style.getPropertyValue(name).trim();
  const font = '"Instrument Sans", system-ui, sans-serif';
  const ink = get("--ink");
  const ink3 = get("--ink-3");
  const color = (slot: ChartColor) => get(`--chart-${slot}`);
  const raised = get("--raised");
  const line = get("--line");
  return {
    ink,
    ink2: get("--ink-2"),
    ink3,
    line,
    grid: get("--chart-grid"),
    surface: get("--surface"),
    raised,
    accent: get("--accent"),
    font,
    color,
    base: {
      backgroundColor: "transparent",
      color: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => color(n as ChartColor)),
      textStyle: { fontFamily: font, fontSize: 12, color: ink3 },
      animation: !matchMedia("(prefers-reduced-motion: reduce)").matches,
      animationDuration: 500,
      animationDurationUpdate: 200,
    },
    tooltip: {
      backgroundColor: raised,
      borderColor: get("--line-strong"),
      borderWidth: 1,
      padding: [8, 12],
      textStyle: { color: ink, fontFamily: font, fontSize: 13 },
      extraCssText:
        "border-radius:10px;box-shadow:var(--shadow-raised);font-variant-numeric:lining-nums tabular-nums;max-width:16rem;white-space:normal;",
      confine: true,
      transitionDuration: 0.1,
    },
    axisText: { color: ink3, fontSize: 12, fontFamily: font },
  };
}

/** Names come from banks and people; never let one become markup. */
export const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
