// Contrast and colour-vision checks on the tokens the running page actually uses.
import { test, expect, open } from "./support/app.ts";

type Rgb = [number, number, number];

const linear = (hex: string): Rgb => {
  const channel = (at: number) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [channel(1), channel(3), channel(5)];
};

/** WCAG contrast ratio. */
function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, bl] = linear(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

// Machado et al. 2009, severity 1.
const vision = {
  normal: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

function oklab(hex: string, kind: keyof typeof vision): Rgb {
  const source = linear(hex);
  const [r, g, b] = vision[kind].map((row) =>
    Math.min(
      1,
      Math.max(
        0,
        row.reduce((sum, weight, i) => sum + weight * source[i]!, 0),
      ),
    ),
  ) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab distance ×100 between two colours as someone with `kind` sees them. */
const distance = (a: string, b: string, kind: keyof typeof vision) => {
  const [x, y] = [oklab(a, kind), oklab(b, kind)];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};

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
        const value = values[name] ?? "";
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

    test("neighbouring chart colours stay apart for colour-blind eyes", () => {
      // Slots are used in order, and a donut puts the last beside the first.
      const close = slots.flatMap((a, i) => {
        const b = slots[(i + 1) % slots.length]!;
        const needed = { normal: 15, protan: 8, deutan: 8, tritan: 6 };
        return Object.entries(needed).flatMap(([kind, floor]) => {
          const d = distance(token(a), token(b), kind as keyof typeof vision);
          return d < floor ? [`${a} and ${b}, ${kind}: ${d.toFixed(1)}`] : [];
        });
      });
      expect(close).toEqual([]);
    });
  });
}
