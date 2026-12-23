// Contrast and colour-vision checks on the tokens the running page actually uses.
import { test, expect, open } from "./support/app.ts";
import { contrast, tooClose } from "./support/colour.ts";

const backgrounds = ["bg", "surface", "raised", "sunken", "hover"];
const inks = [
  "ink",
  "ink-2",
  "ink-3",
  "accent-ink",
  "good",
  "warn",
  "over",
  "info",
];
/** Text and the fill it sits on. */
const textPairs = [
  ...inks.flatMap((ink) => backgrounds.map((bg) => [ink, bg])),
  ["on-accent", "accent"],
  ["on-accent", "accent-hover"],
  ["accent-ink", "accent-wash"],
  ["ink", "accent-wash"],
  ["ink-2", "accent-wash"],
  ["ink-3", "accent-wash"],
  ...["on-answer", "on-answer-2", "on-answer-3"].flatMap((ink) =>
    ["answer-good", "answer-warn", "answer-over"].map((fill) => [ink, fill]),
  ),
  ["good", "good-wash"],
  ["warn", "warn-wash"],
  ["over", "over-wash"],
];
const slots = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `chart-${n}`);
/** Edges and marks that carry meaning need 3:1. */
const markPairs = [
  ...["control", "focus"].flatMap((mark) =>
    ["bg", "surface", "raised"].map((bg) => [mark, bg]),
  ),
  ...["good-mark", "warn-mark", "over-mark"].map((mark) => [mark, "surface"]),
  ...[...slots, "chart-other"].flatMap((mark) =>
    ["bg", "surface"].map((bg) => [mark, bg]),
  ),
];

for (const theme of ["light", "dark"] as const) {
  test.describe(`${theme} tokens`, () => {
    test.use({ colorScheme: theme });

    let token: (name: string) => string;
    test.beforeEach(async ({ page }) => {
      await open(page, "/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const names = [...new Set([...textPairs, ...markPairs].flat()), ...slots];
      const values = await page.evaluate((list) => {
        const style = getComputedStyle(document.documentElement);
        return Object.fromEntries(
          list.map((n) => [n, style.getPropertyValue(`--${n}`).trim()]),
        );
      }, names);
      token = (name) => {
        // The build shortens #ffffff to #fff.
        const value = (values[name] ?? "").replace(
          /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i,
          "#$1$1$2$2$3$3",
        );
        expect(value, `--${name}`).toMatch(/^#[0-9a-f]{6}$/i);
        return value;
      };
    });

    const short = (pairs: string[][], needed: number) =>
      pairs.flatMap(([fore, back]) => {
        const ratio = contrast(token(fore!), token(back!));
        return ratio < needed
          ? [`${fore} on ${back}: ${ratio.toFixed(2)}`]
          : [];
      });

    test("text has 4.5:1", () => {
      expect(short(textPairs, 4.5)).toEqual([]);
    });

    test("controls, focus and chart marks have 3:1", () => {
      expect(short(markPairs, 3)).toEqual([]);
    });

    test("chart colours that can sit side by side stay apart", () => {
      // Each slot beside the next, each beside the first (a donut closes its
      // ring), and grey beside the first and the last two.
      const pairs = [
        ...slots.slice(1).map((b, i) => [slots[i]!, b]),
        ...slots.slice(2).map((b) => [slots[0]!, b]),
        ["chart-other", "chart-1"],
        ["chart-other", "chart-7"],
        ["chart-other", "chart-8"],
      ];
      const close = pairs.flatMap(([a, b]) =>
        tooClose(token(a!), token(b!)).map((why) => `${a} and ${b}: ${why}`),
      );
      expect(close).toEqual([]);
    });
  });
}
