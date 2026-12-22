// The arithmetic of a split being typed. Whole cents throughout.
import { parseCents } from "../../lib/money.ts";

export interface Part {
  category: string;
  text: string;
  percent: boolean;
  /** Added automatically when a posted amount differed from the split. */
  flagged?: boolean;
}

/** A percentage in hundredths, "33.33" to 3333. Null past 100. */
const points = (text: string) => {
  const n = parseCents(text);
  return n === null || n > 10_000 ? null : n;
};

/**
 * What each part comes to, as a size of the whole; null while it can't be
 * read. Parts that are all percentages and reach 100 share out the whole to
 * the cent by largest remainder, so every part stays non-negative.
 */
export function partCents(parts: Part[], total: number): (number | null)[] {
  const shares = parts.map((part) => (part.percent ? points(part.text) : null));
  if (
    parts.length > 0 &&
    shares.every((share): share is number => share !== null && share > 0) &&
    shares.reduce((sum, share) => sum + share, 0) === 10_000
  ) {
    const q = Math.floor(total / 10_000);
    const r = total % 10_000;
    const exact = shares.map((share, i) => ({
      i,
      whole: q * share + Math.floor((r * share) / 10_000),
      rem: (r * share) % 10_000,
    }));
    const cents = exact.map((e) => e.whole);
    let extra = total - cents.reduce((sum, n) => sum + n, 0);
    for (const { i } of exact.toSorted((a, b) => b.rem - a.rem || a.i - b.i)) {
      if (extra <= 0) break;
      cents[i] = cents[i]! + 1;
      extra -= 1;
    }
    return cents;
  }
  return parts.map((part, i) => {
    if (!part.percent) return parseCents(part.text);
    const share = shares[i]!;
    return share === null ? null : Math.round((total * share) / 10_000);
  });
}
