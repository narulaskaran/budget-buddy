// The purchases a refund may draw on, searchable by date window and by what is
// left of each: a max segment tree, so no query reads the whole history.

export class Pool<T> {
  readonly items: readonly T[];
  private readonly days: Int32Array;
  private readonly size: number;
  private readonly max: Float64Array;

  /** `items` must be in ascending day order. */
  constructor(
    items: readonly T[],
    day: (item: T) => number,
    left: (item: T) => number,
  ) {
    this.items = items;
    const n = items.length;
    const days = new Int32Array(n);
    let size = 1;
    while (size < n) size *= 2;
    this.size = size;
    const max = new Float64Array(2 * size);
    for (let i = 0; i < n; i++) {
      const item = items[i]!;
      days[i] = day(item);
      max[size + i] = left(item);
    }
    for (let i = size - 1; i > 0; i--) {
      const l = max[2 * i]!;
      const r = max[2 * i + 1]!;
      max[i] = l > r ? l : r;
    }
    this.days = days;
    this.max = max;
  }

  set(index: number, left: number): void {
    let node = this.size + index;
    this.max[node] = left;
    for (node >>= 1; node > 0; node >>= 1) {
      this.max[node] = Math.max(this.max[2 * node]!, this.max[2 * node + 1]!);
    }
  }

  /** The last item dated `from` to `to` with at least `amount` left, or -1. */
  last(from: number, to: number, amount: number): number {
    const lo = this.firstFrom(from);
    const hi = this.firstFrom(to + 1);
    const find = (node: number, start: number, end: number): number => {
      if (end <= lo || start >= hi || this.max[node]! < amount) return -1;
      if (end - start === 1) return start;
      const mid = (start + end) / 2;
      const right = find(2 * node + 1, mid, end);
      return right >= 0 ? right : find(2 * node, start, mid);
    };
    return find(1, 0, this.size);
  }

  /** Index of the first item on or after `day`. */
  private firstFrom(day: number): number {
    let lo = 0;
    let hi = this.days.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.days[mid]! < day) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}
