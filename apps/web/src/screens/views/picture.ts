// A view as a PNG: its title, dates and legend around the same drawing, in the
// colours of the theme in force.
import type { ChartDrawing } from "@/charts/chart";
import { init } from "@/charts/echarts-canvas";
import { chartTheme } from "@/charts/theme";
import type { ChartColor } from "@/types";

const WIDTH = 960;
const PAD = 36;
const SCALE = 2;
const LINE = 30;
/** More rows than this are in the CSV. */
const ROWS = 40;

export interface Picture {
  title: string;
  /** What was asked, in words. */
  about: string;
  range: string;
  /** The total, with what it is. */
  total: string;
  totalLabel: string;
  legend: { name: string; colour: ChartColor; value?: string }[];
  drawing?: { option: ChartDrawing; height: number; round?: boolean };
  table?: { columns: string[]; rows: { cells: string[]; strong?: boolean }[] };
}

export async function drawPicture(p: Picture): Promise<Blob> {
  const t = chartTheme();
  const display = '"Gabarito", "Instrument Sans", sans-serif';
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d")!;
  const inside = WIDTH - 2 * PAD;
  const cut = (text: string, room: number) => {
    if (g.measureText(text).width <= room) return text;
    let end = text.length;
    while (end > 1 && g.measureText(`${text.slice(0, end)}…`).width > room)
      end--;
    return `${text.slice(0, end).trimEnd()}…`;
  };

  // Where each name of the legend goes, in as many lines as it takes.
  g.font = `14px ${t.font}`;
  const beside = p.drawing?.round;
  const spots: { x: number; y: number; text: string }[] = [];
  let [x, y] = [0, 0];
  if (!beside)
    for (const { name } of p.legend) {
      const text = cut(name, 260);
      const width = g.measureText(text).width + 42;
      if (x && x + width > inside) [x, y] = [0, y + 24];
      spots.push({ x, y, text });
      x += width;
    }
  const legendHeight = spots.length ? y + 36 : 0;
  const drawingHeight = p.drawing
    ? Math.max(p.drawing.height, beside ? p.legend.length * LINE : 0)
    : 0;
  const rows = p.table?.rows.slice(0, ROWS) ?? [];
  const left = (p.table?.rows.length ?? 0) - rows.length;
  const tableHeight = p.table ? (rows.length + 1 + (left ? 1 : 0)) * LINE : 0;
  const top = PAD + 150;
  const height = top + legendHeight + drawingHeight + tableHeight + PAD;

  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  g.scale(SCALE, SCALE);
  g.fillStyle = t.surface;
  g.fillRect(0, 0, WIDTH, height);
  g.textBaseline = "alphabetic";
  const write = (
    text: string,
    at: { x: number; y: number },
    style: { font: string; colour: string; right?: boolean; room?: number },
  ) => {
    g.font = style.font;
    g.fillStyle = style.colour;
    g.textAlign = style.right ? "right" : "left";
    g.fillText(cut(text, style.room ?? inside), at.x, at.y);
  };
  write(
    p.title,
    { x: PAD, y: PAD + 24 },
    {
      font: `600 28px ${display}`,
      colour: t.ink,
    },
  );
  write(
    p.range,
    { x: PAD, y: PAD + 50 },
    {
      font: `15px ${t.font}`,
      colour: t.ink2,
    },
  );
  if (p.about !== p.title)
    write(
      p.about,
      { x: PAD, y: PAD + 71 },
      {
        font: `14px ${t.font}`,
        colour: t.ink3,
      },
    );
  write(
    p.total,
    { x: PAD, y: PAD + 114 },
    {
      font: `600 34px ${display}`,
      colour: t.ink,
    },
  );
  const totalWidth = g.measureText(p.total).width;
  write(
    p.totalLabel,
    { x: PAD + totalWidth + 12, y: PAD + 114 },
    {
      font: `14px ${t.font}`,
      colour: t.ink3,
      room: inside - totalWidth - 12,
    },
  );

  const swatch = (colour: ChartColor, sx: number, sy: number) => {
    g.fillStyle = t.color(colour);
    g.beginPath();
    g.roundRect(sx, sy, 11, 11, 3);
    g.fill();
  };
  spots.forEach((spot, i) => {
    swatch(p.legend[i]!.colour, PAD + spot.x, top + spot.y);
    write(
      spot.text,
      { x: PAD + spot.x + 18, y: top + spot.y + 10 },
      {
        font: `14px ${t.font}`,
        colour: t.ink2,
      },
    );
  });

  if (p.drawing) {
    const width = beside ? p.drawing.height : inside;
    const host = document.createElement("div");
    const chart = init(host, null, {
      renderer: "canvas",
      width,
      height: p.drawing.height,
      devicePixelRatio: SCALE,
    });
    try {
      chart.setOption({
        ...p.drawing.option(t, width),
        animation: false,
        tooltip: { show: false },
      });
      g.drawImage(
        chart.renderToCanvas({ pixelRatio: SCALE }),
        PAD,
        top + legendHeight,
        width,
        p.drawing.height,
      );
    } finally {
      chart.dispose();
    }
    if (beside) {
      const from = PAD + width + 48;
      const start =
        top + Math.max(0, (drawingHeight - p.legend.length * LINE) / 2);
      p.legend.forEach((entry, i) => {
        const line = start + i * LINE + 20;
        swatch(entry.colour, from, line - 10);
        write(
          entry.name,
          { x: from + 20, y: line },
          {
            font: `15px ${t.font}`,
            colour: t.ink,
            room: WIDTH - PAD - from - 160,
          },
        );
        if (entry.value)
          write(
            entry.value,
            { x: WIDTH - PAD, y: line },
            {
              font: `600 15px ${t.font}`,
              colour: t.ink,
              right: true,
            },
          );
      });
    }
  }

  if (p.table) {
    const { columns } = p.table;
    const each = 170;
    const place = (index: number) =>
      index
        ? { x: WIDTH - PAD - (columns.length - 1 - index) * each, right: true }
        : { x: PAD, right: false };
    const line = (
      cells: string[],
      row: number,
      font: string,
      colour: string,
    ) => {
      const base = top + legendHeight + row * LINE + 20;
      cells.forEach((cell, index) => {
        const { x, right } = place(index);
        write(
          cell,
          { x, y: base },
          {
            font,
            colour,
            right,
            room: index ? each - 12 : inside - (columns.length - 1) * each - 12,
          },
        );
      });
      g.fillStyle = t.line;
      g.fillRect(PAD, base + 9, inside, 1);
    };
    line(columns, 0, `14px ${t.font}`, t.ink3);
    rows.forEach((row, i) =>
      line(
        row.cells,
        i + 1,
        `${row.strong ? "600 " : ""}15px ${t.font}`,
        t.ink,
      ),
    );
    if (left)
      write(
        `and ${left} more, in the CSV`,
        { x: PAD, y: top + legendHeight + (rows.length + 1) * LINE + 20 },
        { font: `14px ${t.font}`, colour: t.ink3 },
      );
  }

  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error("No picture"))),
      "image/png",
    ),
  );
}
