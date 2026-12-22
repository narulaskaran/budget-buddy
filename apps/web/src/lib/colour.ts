// A category stores any #RRGGBB; its mark uses the chart colour nearest in hue.
import type { ChartColor } from "@/types";

/** The light theme's chart colours, which is what Recolour stores. */
export const swatches = [
  { color: 1, name: "Blue", hex: "#0083f6" },
  { color: 2, name: "Orange", hex: "#c75a00" },
  { color: 3, name: "Teal", hex: "#008f7a" },
  { color: 4, name: "Gold", hex: "#b08200" },
  { color: 5, name: "Pink", hex: "#c33f7e" },
  { color: 6, name: "Green", hex: "#517d15" },
  { color: 7, name: "Violet", hex: "#7850c6" },
  { color: 8, name: "Red", hex: "#c23933" },
] as const;

/** Hue in degrees, or null for a grey. */
function hue(hex: string): number | null {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) =>
    parseInt(hex.slice(i, i + 2), 16),
  );
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (chroma < 40) return null;
  const sixth =
    max === r
      ? (g - b) / chroma
      : max === g
        ? (b - r) / chroma + 2
        : (r - g) / chroma + 4;
  return (sixth * 60 + 360) % 360;
}

const hues = swatches.map((s) => hue(s.hex)!);
const apart = (a: number, b: number) =>
  Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

export function chartColor(hex: string | null): ChartColor {
  const own = hex ? hue(hex) : null;
  if (own === null) return "other";
  const distance = hues.map((h) => apart(h, own));
  return swatches[distance.indexOf(Math.min(...distance))]!.color;
}
