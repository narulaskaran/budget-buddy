import { describe, expect, test } from "vitest";
import { changeList, type Logged } from "./changes.ts";
import { partCents, type Part } from "./split.ts";

const pct = (...values: string[]): Part[] =>
  values.map((text) => ({ category: "", text, percent: true }));

const amt = (...values: string[]): Part[] =>
  values.map((text) => ({ category: "", text, percent: false }));

describe("partCents", () => {
  test("splits three-way thirds to the exact cent", () => {
    expect(partCents(pct("33.33", "33.33", "33.34"), 1000)).toEqual([
      333, 333, 334,
    ]);
    expect(partCents(pct("33.33", "33.33", "33.34"), 100)).toEqual([
      33, 33, 34,
    ]);
    expect(partCents(pct("33.33", "33.33", "33.34"), 10_000)).toEqual([
      3333, 3333, 3334,
    ]);
  });

  test("splits odd totals evenly by 50/50 without losing a cent", () => {
    expect(partCents(pct("50", "50"), 1001)).toEqual([501, 500]);
    expect(partCents(pct("50", "50"), 1)).toEqual([1, 0]);
  });

  test("never produces a negative cent on multi-way percentage splits", () => {
    for (const total of [1, 3, 5, 11, 17, 99, 101]) {
      const parts = partCents(pct("2", "33", "33", "32"), total);
      expect(parts.every((n) => n !== null && n >= 0)).toBe(true);
      expect(parts.reduce<number>((sum, n) => sum + n!, 0)).toBe(total);
    }
    expect(partCents(pct("2", "33", "33", "32"), 11)).toEqual([0, 4, 4, 3]);
    expect(partCents(pct("2", "33", "33", "32"), 5)).toEqual([0, 2, 2, 1]);
  });

  test("stays exact on large totals without floating-point overflow", () => {
    const total = 1_000_000_000_000;
    const parts = partCents(pct("33.33", "33.33", "33.34"), total);
    expect(parts).toEqual([333_300_000_000, 333_300_000_000, 333_400_000_000]);
    expect(parts.reduce<number>((sum, n) => sum + n!, 0)).toBe(total);
  });

  test("keeps parts non-negative and exact across totals and 100% splits", () => {
    const splits = [
      ["25", "25", "25", "25"],
      ["10", "30", "30", "30"],
      ["1", "33", "33", "33"],
      ["0.01", "49.99", "50"],
      ["12.5", "12.5", "25", "50"],
    ];
    for (const spec of splits) {
      for (const total of [1, 2, 5, 11, 37, 100, 999, 10_003]) {
        const result = partCents(pct(...spec), total);
        expect(
          result.every((n) => n !== null && Number.isInteger(n) && n >= 0),
        ).toBe(true);
        expect(result.reduce<number>((sum, n) => sum + n!, 0)).toBe(total);
      }
    }
  });

  test("returns partial or null amounts when inputs are incomplete or invalid", () => {
    // 99.99% does not reach 100%, so the missing cent stays unassigned.
    expect(partCents(pct("33.33", "33.33", "33.33"), 1000)).toEqual([
      333, 333, 333,
    ]);
    expect(partCents(amt("12.34", ""), 2000)).toEqual([1234, null]);
    expect(partCents(pct("100.01", "-5", "abc"), 1000)).toEqual([
      null,
      null,
      null,
    ]);
    expect(
      partCents(
        [
          { category: "", text: "33.33", percent: true },
          { category: "", text: "6.67", percent: false },
        ],
        1000,
      ),
    ).toEqual([333, 667]);
  });
});

describe("changeList", () => {
  const entry = (over: Partial<Logged>): Logged => ({
    batchId: "b1",
    at: "2026-03-18T14:00:00.000Z",
    shared: false,
    actor: "user",
    entity: "transactions",
    rowId: "tx1",
    field: "notes",
    before: "null",
    after: '"Hi"',
    ...over,
  });

  const cats = (id: string) => ({ c1: "Groceries", c2: "Coffee" })[id];
  const tags = (id: string) => ({ t1: "Trip" })[id];

  test("marks removed tag additions as not undoable and labels restored tags", () => {
    const log: Logged[] = [
      entry({
        batchId: "b1",
        entity: "transaction_tags",
        rowId: "link1",
        field: "transaction_id",
        before: "null",
        after: '"tx1"',
      }),
      entry({
        batchId: "b1",
        entity: "transaction_tags",
        rowId: "link1",
        field: "tag_id",
        before: "null",
        after: '"t1"',
      }),
      entry({
        batchId: "b1",
        entity: "transaction_tags",
        rowId: "link1",
        field: "$created",
        before: "null",
        after: "10",
      }),
      entry({
        batchId: "b2",
        entity: "transaction_tags",
        rowId: "link1",
        field: "deleted_at",
        before: "null",
        after: '"2026-03-18T14:01:00.000Z"',
      }),
    ];
    expect(
      changeList(log, cats, tags).map((h) => [h.id, h.label, h.undoable]),
    ).toEqual([
      ["b2", "Removed tag Trip", true],
      ["b1", "Added tag Trip", false],
    ]);

    const restored = [
      ...log,
      entry({
        batchId: "b3",
        entity: "transaction_tags",
        rowId: "link1",
        field: "deleted_at",
        before: '"2026-03-18T14:01:00.000Z"',
        after: "null",
      }),
    ];
    expect(
      changeList(restored, cats, tags).map((h) => [h.id, h.label, h.undoable]),
    ).toEqual([
      ["b3", "Restored tag Trip", true],
      ["b2", "Removed tag Trip", false],
      ["b1", "Added tag Trip", false],
    ]);
  });

  test("orders newest first, formats fields, and preserves shared flag", () => {
    const log: Logged[] = [
      entry({
        batchId: "b1",
        shared: true,
        field: "category_id",
        before: "null",
        after: '"c1"',
      }),
      entry({
        batchId: "b2",
        field: "category_id",
        before: '"c1"',
        after: '"c2"',
      }),
      entry({
        batchId: "b3",
        field: "$splits",
        before: "[]",
        after: JSON.stringify([{ amountCents: -500 }, { amountCents: -500 }]),
      }),
      entry({
        batchId: "b4",
        field: "spread_months",
        before: "1",
        after: "6",
      }),
    ];
    expect(
      changeList(log, cats, tags).map((h) => [
        h.id,
        h.label,
        h.shared,
        h.undoable,
      ]),
    ).toEqual([
      ["b4", "Spread over 6 months", false, true],
      ["b3", "Split into 2 parts", false, true],
      ["b2", "Category: Coffee", false, true],
      ["b1", "Category: Groceries", true, false],
    ]);
  });
});
