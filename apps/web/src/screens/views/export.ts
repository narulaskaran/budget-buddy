// A view's answer as a file: its figures, or a picture of it.
import type { ChartDrawing } from "@/charts/chart";
import { rangeLabel } from "@/components/date-range";
import { notify } from "@/components/ui/toast";
import { download } from "@/lib/download";
import { isPeriod } from "@budget-buddy/domain";
import type { Shown } from "./data.ts";
import { legendOf } from "./view-chart.tsx";
import {
  describe,
  dimensionName,
  fileName,
  formatValue,
  linesOf,
  measureName,
  toCsv,
} from "./words.ts";

export function saveCsv(name: string, { result, show }: Shown) {
  download(
    `${fileName(name, result.range)}.csv`,
    new Blob([toCsv(result, show)], { type: "text/csv;charset=utf-8" }),
  );
}

export async function savePicture(
  name: string,
  { result, show, query }: Shown,
  drawing: ChartDrawing | null,
) {
  const format = formatValue(result.measure);
  const lying = show === "bars" && !result.groupBy.some(isPeriod);
  try {
    const { drawPicture } = await import("./picture.ts");
    const blob = await drawPicture({
      title: name,
      about: describe({ query }),
      range: rangeLabel(result.range),
      total: format(result.total),
      totalLabel: measureName(result.measure),
      legend: legendOf(show, result),
      drawing: drawing
        ? {
            option: drawing,
            height:
              show === "donut"
                ? 260
                : lying
                  ? Math.max(120, result.groups.length * 40)
                  : 360,
            round: show === "donut",
          }
        : undefined,
      table:
        show === "table"
          ? {
              columns: [
                result.groupBy.map(dimensionName).join(", "),
                measureName(result.measure),
                ...(result.previousRange ? ["Before"] : []),
              ],
              rows: linesOf(result, show).map((line) => ({
                cells: [
                  line.keys.length > 1
                    ? `    ${line.labels[1]}`
                    : line.labels[0]!,
                  format(line.value),
                  ...(result.previousRange ? [format(line.previous ?? 0)] : []),
                ],
                strong: result.groupBy.length > 1 && line.keys.length === 1,
              })),
            }
          : undefined,
    });
    download(`${fileName(name, result.range)}.png`, blob);
  } catch {
    notify(
      "Couldn’t make that picture",
      undefined,
      "The CSV has the same figures.",
    );
  }
}
