// Chance that depends only on the seed and a name, so a row does not change
// when another is added, or when the household is built on another day.

/** A number in [0, 1) for this seed and key. */
export function chance(seed: number, key: string): number {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < key.length; i++)
    hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35) >>> 0;
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x1_0000_0000;
}

/** A whole number from `low` to `high`, both included. */
export const between = (
  seed: number,
  key: string,
  [low, high]: readonly [number, number],
): number => low + Math.floor(chance(seed, key) * (high - low + 1));
