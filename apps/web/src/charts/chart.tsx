import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { EChartsCoreOption } from "echarts/core";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/theme";
import { chartTheme, type ChartTheme } from "./theme.ts";

type Library = typeof import("./echarts.ts");
let library: Promise<Library> | undefined;
const load = () =>
  (library ??= import("./echarts.ts").catch((error: unknown) => {
    library = undefined;
    throw error;
  }));

/** What is drawn; tests find their way round the SVG by it. */
export type ChartKind =
  "pace" | "trend" | "in-out" | "bars" | "donut" | "sankey";

/** What a chart draws, for drawing it again elsewhere, such as in a picture. */
export type ChartDrawing = (
  theme: ChartTheme,
  width: number,
) => EChartsCoreOption;
export type ChartHandle = RefObject<ChartDrawing | null>;

export interface ChartData {
  columns: string[];
  rows: string[][];
}

export interface ChartProps {
  onPoint?: (name: string, edgeIndex?: number, id?: string) => void;
  /** Says what the chart shows, in words, with the numbers that matter. */
  summary: string;
  /** The same data as a table. */
  data: ChartData;
  height?: number;
  className?: string;
  /** Said under the chart, beside the way to its table. */
  note?: ReactNode;
}

/**
 * Every chart: a fixed height (so nothing shifts), the library loaded on first
 * use, theme from tokens, and a table twin.
 */
export function Chart({
  kind,
  onPoint,
  empty,
  summary,
  data,
  height = 240,
  className,
  option,
  children,
  listed,
  note,
  handle,
}: ChartProps & {
  handle?: ChartHandle;
  kind: ChartKind;
  /** There is nothing to draw: say what will be here instead. */
  empty?: string;
  /** The same figures are already listed beside the chart, so no table twin. */
  listed?: boolean;
  option: ChartDrawing;
  /** Drawn over the plot, such as a donut's total. */
  children?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [table, setTable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const theme = useTheme();
  const build = useRef(option);
  const pick = useRef(onPoint);
  pick.current = onPoint;
  build.current = option;
  useLayoutEffect(() => {
    if (!handle) return;
    handle.current = empty ? null : option;
    return () => {
      handle.current = null;
    };
  }, [handle, option, empty]);
  const redraw = useRef<(animate?: boolean) => void>(undefined);
  const drawnTheme = useRef(theme);
  const tableId = useId();

  useEffect(() => {
    if (empty) return;
    let disposed = false;
    let dispose: (() => void) | undefined;
    setState("loading");
    load().then(
      ({ init }) => {
        const element = host.current;
        if (disposed || !element) return;
        const chart = init(element, null, { renderer: "svg" });
        chart.on("click", (event) =>
          pick.current?.(
            event.name,
            event.dataType === "edge" ? event.dataIndex : undefined,
            (event.data as { id?: string } | undefined)?.id,
          ),
        );
        redraw.current = (animate = true) => {
          const colours = chartTheme();
          // Halos and gaps are painted in whatever the chart sits on.
          const behind = element.closest("[data-panel]")
            ? colours.surface
            : element.closest("[data-statement]")
              ? colours.statement
              : colours.bg;
          const next = build.current(
            { ...colours, surface: behind },
            element.clientWidth,
          );
          element.dataset.animation = String(next.animation ?? true);
          chart.setOption(animate ? next : { ...next, animation: false }, true);
          element.dataset.draws = String(
            Number(element.dataset.draws ?? 0) + 1,
          );
        };
        redraw.current();
        let { clientWidth: width, clientHeight: tall } = element;
        const observer = new ResizeObserver(() => {
          if (element.clientWidth === width && element.clientHeight === tall)
            return;
          ({ clientWidth: width, clientHeight: tall } = element);
          chart.resize();
          redraw.current?.();
        });
        observer.observe(element);
        // Labels are measured with the font: draw again only if it wasn't in.
        if (!document.fonts.check('600 12px "IBM Plex Sans"'))
          void document.fonts.ready.then(() => !disposed && redraw.current?.());
        dispose = () => {
          observer.disconnect();
          chart.dispose();
          redraw.current = undefined;
        };
        setState("ready");
      },
      () => !disposed && setState("failed"),
    );
    return () => {
      disposed = true;
      dispose?.();
    };
  }, [attempt, empty]);

  // Redraw on new data or a theme change. A theme change must be instant, and
  // in the same frame as the page around it.
  useLayoutEffect(() => {
    redraw.current?.(drawnTheme.current === theme);
    drawnTheme.current = theme;
  }, [option, theme]);

  if (empty)
    return (
      <div
        data-chart="empty"
        data-kind={kind}
        className={cn(
          "flex flex-col items-center justify-center gap-1 rounded-control border border-dashed border-line-strong px-4 text-center",
          className,
        )}
        style={{ height }}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 96 40"
          className="mb-2 h-10 w-24 fill-skeleton"
        >
          <rect x="6" y="20" width="14" height="18" rx="3" />
          <rect x="30" y="10" width="14" height="28" rx="3" />
          <rect x="54" y="26" width="14" height="12" rx="3" />
          <rect x="78" y="4" width="14" height="34" rx="3" />
        </svg>
        <p className="text-heading">Nothing to chart yet</p>
        <p className="max-w-[36ch] text-small text-ink-3">{empty}</p>
      </div>
    );

  return (
    <figure className={cn("chart-frame m-0 min-w-0", className)}>
      <div className="relative" style={{ height }}>
        <div
          ref={host}
          role="img"
          aria-label={summary}
          data-chart={state}
          data-kind={kind}
          className="absolute inset-0"
        />
        {state === "loading" && (
          <Skeleton className="absolute inset-x-0 inset-y-3 rounded-control" />
        )}
        {state === "failed" && (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-ink-2"
          >
            <p>Couldn’t draw this chart. The numbers are below.</p>
            <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </div>
        )}
        {children}
      </div>
      <figcaption
        className={cn("flex justify-between gap-x-4", listed && "hidden")}
      >
        <div
          className={cn(
            "min-w-0 flex-1 text-micro text-ink-3",
            kind !== "pace" && "pt-1.5",
          )}
        >
          {note}
        </div>
        <button
          type="button"
          aria-expanded={table}
          aria-controls={tableId}
          onClick={() => setTable(!table)}
          className="min-h-11 shrink-0 self-start rounded-tag px-1 text-micro font-medium text-accent-ink underline decoration-line-strong underline-offset-4 hover:text-ink md:min-h-8"
        >
          {table ? "Hide table" : "Show as table"}
        </button>
      </figcaption>
      <div id={tableId} hidden={!table && state !== "failed"}>
        {(table || state === "failed") && (
          <div
            // A scrollable region must be reachable by keyboard.
            tabIndex={0}
            role="region"
            aria-label={`Table: ${summary}`}
            className="max-h-64 overflow-auto rounded-control border border-line"
          >
            <table className="tabular w-full text-small">
              <thead className="sticky top-0 bg-sunken">
                <tr>
                  {data.columns.map((column, index) => (
                    <th
                      key={column}
                      scope="col"
                      className={cn(
                        "px-3 py-2 font-medium",
                        index ? "pl-4 text-right" : "text-left",
                      )}
                    >
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row, line) => (
                  // Labels can repeat; the position cannot.
                  <tr key={line} className="border-t border-line">
                    {row.map((cell, index) =>
                      index ? (
                        <td key={index} className="py-1.5 pr-3 pl-4 text-right">
                          {cell}
                        </td>
                      ) : (
                        <th
                          key={index}
                          scope="row"
                          className="px-3 py-1.5 text-left font-normal"
                        >
                          {cell}
                        </th>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </figure>
  );
}
