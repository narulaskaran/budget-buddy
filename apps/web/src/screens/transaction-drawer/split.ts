// The arithmetic of a split being typed. Whole cents throughout.
import { parseCents } from "@/lib/money";

export interface Part {
  category: string;
  text: string;
  percent: boolean;
}

/** A percentage in hundredths, "33.33" to 3333. Null past 100. */
const points = (text: string) => {
  const n = parseCents(text);
  return n === null || n > 10_000 ? null : n;
};

/**
 * What each part comes to, as a size of the whole; null while it can't be
 * read. Parts that are all percentages and reach 100 share out the whole to
 * the cent: rounding lands on the first.
 */
export function partCents(parts: Part[], total: number): (number | null)[] {
  const cents = parts.map((part) => {
    if (!part.percent) return parseCents(part.text);
    const share = points(part.text);
    return share === null ? null : Math.round((total * share) / 10_000);
  });
  const whole = parts.every((part) => part.percent && points(part.text));
  if (
    whole &&
    parts.reduce((sum, part) => sum + points(part.text)!, 0) === 10_000
  )
    cents[0] = total - cents.slice(1).reduce<number>((sum, n) => sum + n!, 0);
  return cents;
}
