import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { EChartsCoreOption } from "echarts/core";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/theme";
import { readChartTheme, type ChartTheme } from "./theme.ts";

type Library = typeof import("./echarts.ts");
let library: Promise<Library> | undefined;
const load = () =>
  (library ??= import("./echarts.ts").catch((error: unknown) => {
    library = undefined;
    throw error;
  }));

export interface ChartData {
  columns: string[];
  rows: string[][];
}

export interface ChartProps {
  /** Says what the chart shows, in words, with the numbers that matter. */
  summary: string;
  /** The same data as a table. */
  data: ChartData;
  height?: number;
  className?: string;
}

/**
 * Every chart: a fixed height (so nothing shifts), the library loaded on first
 * use, theme from tokens, and a table twin.
 */
export function Chart({
  summary,
  data,
  height = 240,
  className,
  option,
  children,
  listed,
}: ChartProps & {
  /** The same figures are already listed beside the chart, so no table twin. */
  listed?: boolean;
  option: (theme: ChartTheme, width: number) => EChartsCoreOption;
  /** Drawn over the plot, such as a donut's total. */
  children?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [table, setTable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const theme = useTheme();
  const build = useRef(option);
  build.current = option;
  const redraw = useRef<() => void>(undefined);
  const tableId = useId();

  useEffect(() => {
    let disposed = false;
    let dispose: (() => void) | undefined;
    setState("loading");
    load().then(
      ({ init }) => {
        const element = host.current;
        if (disposed || !element) return;
        const chart = init(element, null, { renderer: "svg" });
        redraw.current = () => {
          const next = build.current(readChartTheme(), element.clientWidth);
          element.dataset.animation = String(next.animation ?? true);
          chart.setOption(next, true);
        };
        redraw.current();
        let width = element.clientWidth;
        const observer = new ResizeObserver(() => {
          if (element.clientWidth === width) return;
          width = element.clientWidth;
          chart.resize();
          redraw.current?.();
        });
        observer.observe(element);
        // Labels are measured with the font, so draw again once it is in.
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
  }, [attempt]);

  // Redraw on new data or a theme change.
  useEffect(() => redraw.current?.(), [option, theme]);

  return (
    <figure className={cn("chart-frame m-0 min-w-0", className)}>
      <div className="relative" style={{ height }}>
        <div
          ref={host}
          role="img"
          aria-label={summary}
          data-chart={state}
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
      <figcaption className={cn("flex justify-end", listed && "hidden")}>
        <button
          type="button"
          aria-expanded={table}
          aria-controls={tableId}
          onClick={() => setTable(!table)}
          className="min-h-11 rounded-tag px-1 text-micro font-medium text-ink-3 underline decoration-line-strong underline-offset-4 hover:text-ink md:min-h-8"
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
                        index ? "text-right" : "text-left",
                      )}
                    >
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row[0]} className="border-t border-line">
                    {row.map((cell, index) =>
                      index ? (
                        <td key={index} className="px-3 py-1.5 text-right">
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
