// A small seeded generator (mulberry32) for property tests. A failing run names
// its seed; rerun with that seed alone to reproduce it.
export interface Random {
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
  chance(p: number): boolean;
  shuffle<T>(items: readonly T[]): T[];
}

function random(seed: number): Random {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (min: number, max: number): number =>
    min + Math.floor(next() * (max - min + 1));
  return {
    int,
    pick: <T>(items: readonly T[]): T => items[int(0, items.length - 1)] as T,
    chance: (p) => next() < p,
    shuffle: <T>(items: readonly T[]): T[] => {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = int(0, i);
        [out[i], out[j]] = [out[j] as T, out[i] as T];
      }
      return out;
    },
  };
}

export function forAllSeeds(
  property: (r: Random) => void,
  runs = 300,
  from = 1,
): void {
  for (let seed = from; seed < from + runs; seed += 1) {
    try {
      property(random(seed));
    } catch (error) {
      console.error(`Property failed with seed ${seed}`);
      throw new Error(
        `seed ${seed}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }
}
