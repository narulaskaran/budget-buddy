// The one chart theme. Colours are read from the tokens in force, so charts
// follow light and dark without a second palette here.
import type { ChartColor } from "@/types";
import { currentTheme } from "@/theme/theme";

export interface ChartTheme {
  ink: string;
  ink2: string;
  ink3: string;
  line: string;
  grid: string;
  surface: string;
  /** The page behind a chart that sits on no panel. */
  bg: string;
  /** The strip that opens a page. */
  statement: string;
  raised: string;
  accent: string;
  /** Today, wherever a chart marks it. */
  coin: string;
  font: string;
  color: (slot: ChartColor) => string;
  /** Spread into every option. */
  base: Record<string, unknown>;
  tooltip: Record<string, unknown>;
  axisText: Record<string, unknown>;
}

/**
 * Chart colours follow the order things are drawn in, never a caller's choice:
 * only neighbours in the palette are known to stay apart.
 */
export const slot = (index: number): ChartColor =>
  index < SLOTS ? ((index + 1) as ChartColor) : "other";

export const SLOTS = 8;

/** More than eight series never get a ninth colour: the tail becomes "Other". */
export function fold<T>(items: T[], rest: (tail: T[]) => T): T[] {
  return items.length > SLOTS
    ? [...items.slice(0, SLOTS - 1), rest(items.slice(SLOTS - 1))]
    : items;
}

/** How many category labels to skip so that neighbours don't touch. */
export function labelStep(count: number, plotWidth: number, labelWidth = 36) {
  return Math.max(1, Math.ceil((count * labelWidth) / Math.max(1, plotWidth)));
}

let cache: { key: string; theme: ChartTheme } | undefined;

/** Read once per theme, however many charts are on the page. */
export function chartTheme(): ChartTheme {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const key = `${currentTheme()} ${still}`;
  if (cache?.key !== key) cache = { key, theme: read(!still) };
  return cache.theme;
}

function read(animation: boolean): ChartTheme {
  const style = getComputedStyle(document.documentElement);
  const get = (name: string) => style.getPropertyValue(name).trim();
  const font = '"IBM Plex Sans", system-ui, sans-serif';
  const ink = get("--ink");
  const ink3 = get("--ink-3");
  // Resolve every slot now, so drawing a chart never reads the page again.
  const colours: Record<ChartColor, string> = {
    1: get("--chart-1"),
    2: get("--chart-2"),
    3: get("--chart-3"),
    4: get("--chart-4"),
    5: get("--chart-5"),
    6: get("--chart-6"),
    7: get("--chart-7"),
    8: get("--chart-8"),
    other: get("--chart-other"),
  };
  const color = (slot: ChartColor) => colours[slot];
  const raised = get("--raised");
  const line = get("--line");
  return {
    ink,
    ink2: get("--ink-2"),
    ink3,
    line,
    grid: get("--chart-grid"),
    surface: get("--surface"),
    bg: get("--bg"),
    statement: get("--statement"),
    raised,
    accent: get("--accent"),
    coin: get("--coin"),
    font,
    color,
    base: {
      backgroundColor: "transparent",
      color: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => color(n as ChartColor)),
      textStyle: { fontFamily: font, fontSize: 12, color: ink3 },
      animation,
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
        "border-radius:8px;box-shadow:var(--shadow-raised);font-variant-numeric:lining-nums tabular-nums;max-width:16rem;white-space:normal;",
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
