import { expect, test } from "vitest";
import type { SavedView } from "../views/words.ts";
import {
  fullRows,
  moved,
  questionOf,
  readDates,
  sizeAt,
  sizeBeside,
  sizeFor,
  writeDates,
} from "./words.ts";

test("dates survive the address, and nonsense is no dates at all", () => {
  for (const range of [
    { from: "2026-01-31", to: "2026-02-01" },
    { last: 6, unit: "month", until: "last" },
    { last: 30, unit: "day", until: "today" },
    { last: 1, unit: "year", until: "end" },
  ] as const)
    expect(readDates(writeDates(range))).toEqual(range);
  expect(readDates({})).toBeUndefined();
  for (const dates of [
    "2026-02-30,2026-03-01",
    "2026-03-02,2026-03-01",
    "2026-03-02",
    "2026-03-01,2026-03-02,2026-03-03",
    "0-month-today",
    "3-moon-today",
    ",",
  ])
    expect(readDates({ dates }), dates).toBeUndefined();
});

test("a width snaps to the nearest size", () => {
  expect([0.1, 0.4, 0.45, 0.6, 0.8, 0.9, 2].map(sizeAt)).toEqual([
    "small",
    "small",
    "medium",
    "large",
    "large",
    "full",
    "full",
  ]);
  expect(sizeBeside("small", -1)).toBe("small");
  expect(sizeBeside("small", 1)).toBe("medium");
  expect(sizeBeside("full", 1)).toBe("full");
});

test("moving keeps everything else in order", () => {
  const list = ["a", "b", "c", "d"].map((id) => ({ id }));
  const order = (id: string, to: number) =>
    moved(list, id, to)
      .map((e) => e.id)
      .join("");
  expect(order("a", 2)).toBe("bcad");
  expect(order("d", 0)).toBe("dabc");
  expect(order("b", 1)).toBe("abcd");
});

const view: SavedView = {
  id: "v",
  name: "By day",
  show: "bars",
  query: {
    measure: "spending",
    range: { last: 1, unit: "month", until: "today" },
    groupBy: ["day"],
    compare: "last-year",
  },
  missing: [],
};

test("shared dates replace a view's own, and what no longer fits them goes", () => {
  expect(questionOf(view, undefined, "2026-03-10")).toEqual({
    show: "bars",
    query: view.query,
  });
  const dates = { from: "2025-01-01", to: "2025-03-31" };
  expect(questionOf(view, dates, "2026-03-10")).toEqual({
    show: "bars",
    query: { ...view.query, range: dates },
  });
  // Ten years by day is no chart, and has no year before it to compare with.
  const years = { last: 10, unit: "year", until: "today" } as const;
  expect(questionOf(view, years, "2026-03-10")).toEqual({
    show: "figure",
    query: { measure: "spending", range: years },
  });
});

test("a view is pinned at a size that suits it", () => {
  expect(sizeFor(view)).toBe("large");
  expect(sizeFor({ show: "figure", query: view.query })).toBe("small");
  expect(
    sizeFor({ show: "donut", query: { ...view.query, groupBy: ["category"] } }),
  ).toBe("medium");
});

test("two columns leave no hole", () => {
  const sizes = (...all: ("small" | "medium" | "large" | "full")[]) =>
    [
      ...fullRows(all.map((size, i) => ({ id: String(i), viewId: "v", size }))),
    ].join("");
  expect(sizes("small", "small", "small", "large", "small", "medium")).toBe(
    "23",
  );
  expect(sizes("small", "small", "medium")).toBe("2");
  expect(sizes("full", "medium", "medium")).toBe("0");
  expect(sizes()).toBe("");
});
