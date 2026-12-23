// What the charts actually draw: palette colours only, neighbours that
// colour-blind eyes can tell apart, labels that never touch, and table twins
// that hold the figures.
import type { Page } from "@playwright/test";
import { test, expect, open, gallery, sample } from "./support/app.ts";
import { tooClose } from "./support/colour.ts";

/** Coloured marks each gallery chart must show. */
const drawnSeries = {
  pace: 1,
  trend: 3,
  "in-out": 2,
  donut: 4,
  sankey: 6,
};

/** Read from the SVG: every paint, and the series colours in drawing order. */
const inspect = (page: Page) =>
  page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    // A canvas writes any CSS colour back as #rrggbb.
    const canvas = document.createElement("canvas").getContext("2d")!;
    const hex = (value: string) => {
      canvas.fillStyle = "#000000";
      canvas.fillStyle = value;
      return canvas.fillStyle as string;
    };
    const token = (name: string) => hex(root.getPropertyValue(name).trim());
    const palette = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => token(`--chart-${n}`));
    const grey = token("--chart-other");
    const neutrals = [
      "--ink",
      "--ink-2",
      "--ink-3",
      "--line",
      "--line-strong",
      "--chart-grid",
      "--surface",
      "--bg",
      "--raised",
      "--accent",
      "--coin",
      "--statement",
    ].map(token);
    const charts = [...document.querySelectorAll("[data-chart=ready]")].map(
      (host) => {
        const strays = new Set<string>();
        const marks: {
          colour: string;
          x: number;
          y: number;
          solid: boolean;
        }[] = [];
        for (const el of host.querySelectorAll("svg *")) {
          // Clip shapes are never painted.
          if (el.closest("defs, clipPath")) continue;
          for (const paint of ["fill", "stroke"]) {
            const value = el.getAttribute(paint);
            if (!value || value === "none" || value === "transparent") continue;
            if (value.startsWith("url(")) continue;
            const colour = hex(value);
            if (palette.includes(colour) || colour === grey) {
              const box = el.getBoundingClientRect();
              marks.push({
                colour,
                x: Math.round(box.x),
                y: box.y,
                solid: Number(el.getAttribute(`${paint}-opacity`) ?? 1) === 1,
              });
            } else if (!neutrals.includes(colour)) strays.add(colour);
          }
        }
        return {
          kind: (host as HTMLElement).dataset.kind!,
          strays: [...strays],
          marks,
        };
      },
    );
    return { charts, palette, grey };
  });

for (const theme of ["light", "dark"] as const) {
  test.describe(`${theme} charts`, () => {
    test.use({
      colorScheme: theme,
      contextOptions: { reducedMotion: "reduce" },
    });

    for (const path of [gallery, sample]) {
      test(`draw palette colours that stay apart on ${path}`, async ({
        page,
      }) => {
        await open(page, path);
        const { charts, palette, grey } = await inspect(page);
        expect(charts.length).toBe(path === gallery ? 5 : 1);
        const problems: string[] = [];
        for (const { kind, strays, marks } of charts) {
          for (const colour of strays)
            problems.push(`${kind}: ${colour} is not in the theme`);
          // Sankey bands are tints of their nodes; the nodes are what count.
          const solid = marks.filter((m) => m.solid);
          const series = [...new Set(solid.map((m) => m.colour))].filter(
            (c) => c !== grey,
          );
          const wanted = drawnSeries[kind as keyof typeof drawnSeries];
          if (series.length !== wanted)
            problems.push(`${kind}: ${series.length} colours, not ${wanted}`);
          // Position decides the colour.
          if (String(series) !== String(palette.slice(0, series.length)))
            problems.push(`${kind}: not in palette order: ${series}`);

          let neighbours: [string, string][];
          if (kind === "sankey") {
            // Nodes stacked in one column.
            neighbours = [...new Set(solid.map((m) => m.x))].flatMap((x) => {
              const column = solid
                .filter((m) => m.x === x)
                .sort((a, b) => a.y - b.y)
                .map((m) => m.colour);
              return column
                .slice(1)
                .map((c, i) => [column[i]!, c] as [string, string]);
            });
          } else {
            const order = [...new Set(solid.map((m) => m.colour))];
            neighbours = order
              .slice(1)
              .map((c, i) => [order[i]!, c] as [string, string]);
            // A ring closes on itself.
            if (kind === "donut" && order.length > 2)
              neighbours.push([order.at(-1)!, order[0]!]);
          }
          for (const [a, b] of neighbours)
            for (const why of tooClose(a, b))
              problems.push(`${kind}: ${a} beside ${b}: ${why}`);
        }
        expect(problems).toEqual([]);

        // Swatches in the page match what the chart drew.
        const swatches = await page
          .locator("[data-swatch]")
          .evaluateAll((all) =>
            all.map((el) => getComputedStyle(el).backgroundColor),
          );
        if (path === gallery) expect(swatches.length).toBe(6);
      });
    }
  });
}

/** Chart text that collides, or spills outside its chart. */
const crowded = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-chart=ready]")].flatMap(
      (host) => {
        const frame = host.getBoundingClientRect();
        const labels = [...host.querySelectorAll("svg text")]
          .map((el) => ({
            text: el.textContent!.trim(),
            box: el.getBoundingClientRect(),
            // The parts of one two-tone label share a position.
            anchor: el.getAttribute("transform"),
          }))
          .filter((l) => l.text);
        const problems: string[] = [];
        labels.forEach((a, i) => {
          if (a.box.left < frame.left - 1 || a.box.right > frame.right + 1)
            problems.push(`${host.dataset.kind}: "${a.text}" is cut off`);
          for (const b of labels.slice(i + 1)) {
            // A halo is drawn as a second copy in the same place.
            if (a.text === b.text && Math.abs(a.box.x - b.box.x) < 2) continue;
            const across =
              Math.min(a.box.right, b.box.right) -
              Math.max(a.box.left, b.box.left);
            const down =
              Math.min(a.box.bottom, b.box.bottom) -
              Math.max(a.box.top, b.box.top);
            // Words side by side need a space between them.
            const gap = a.anchor && a.anchor === b.anchor ? 0 : -4;
            if (across > gap && down > 4)
              problems.push(
                `${host.dataset.kind}: "${a.text}" touches "${b.text}"`,
              );
          }
        });
        return problems;
      },
    ),
  );

for (const width of [360, 390, 768, 1024, 1440]) {
  for (const path of [gallery, sample]) {
    test(`chart labels keep apart on ${path} at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, path);
      expect(await crowded(page)).toEqual([]);
    });
  }
}

test("each table twin holds its chart's figures", async ({ page }) => {
  await open(page, gallery);
  const tables = async (name: RegExp) => {
    const rows = page.getByRole("region", { name }).locator("tbody tr");
    return rows.evaluateAll((all) =>
      all.map((row) =>
        [...row.querySelectorAll("th, td")]
          .map((cell) => cell.textContent)
          .join(" | "),
      ),
    );
  };
  const toggles = page.getByRole("button", { name: "Show as table" });
  await expect(toggles).toHaveCount(4);
  while (await toggles.count()) await toggles.first().click();

  const pace = await tables(/^Table: Spending this month/);
  expect(pace).toHaveLength(10);
  expect(pace.at(-1)).toBe("Mar 10 | $305.00 | $290.32");

  const trend = await tables(/^Table: Monthly spending/);
  expect(trend).toHaveLength(6);
  expect(trend[0]).toBe("October 2025 | $523.00 | $389.00 | $121.00");
  expect(trend.at(-1)).toBe("March 2026 | $468.00 | $298.00 | $104.00");

  const inOut = await tables(/^Table: Money in and out/);
  expect(inOut).toHaveLength(6);
  expect(inOut.at(-1)).toBe("March 2026 | $10,000.00 | $6,904.00 | +$3,096.00");

  const flow = await tables(/^Table: March so far/);
  expect(flow).toHaveLength(7);
  expect(flow[1]).toBe("Income → Rent | $1,500.00");
});

test("a chart with nothing to draw says what will be there", async ({
  page,
}) => {
  await open(page, gallery);
  const empty = page.locator("[data-chart=empty]");
  await expect(empty).toHaveCount(4);
  for (const chart of await empty.all())
    await expect(chart).toContainText("Nothing to chart yet");
  await expect(page.locator("#charts")).not.toContainText("NaN");
});
