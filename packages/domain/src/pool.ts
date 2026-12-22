// The purchases a refund may draw on, searchable by date window and by what is
// left of each: a max segment tree, so no query reads the whole history.

export class Pool<T> {
  readonly items: readonly T[];
  private readonly days: number[];
  private readonly size: number;
  private readonly max: number[];

  /** `items` must be in ascending day order. */
  constructor(
    items: readonly T[],
    day: (item: T) => number,
    left: (item: T) => number,
  ) {
    this.items = items;
    this.days = items.map(day);
    let size = 1;
    while (size < items.length) size *= 2;
    this.size = size;
    this.max = Array.from({ length: 2 * size }, () => 0);
    items.forEach((item, i) => this.set(i, left(item)));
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
