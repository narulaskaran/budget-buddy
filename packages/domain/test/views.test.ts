import { describe, expect, it } from "vitest";
import { resolveRange, showsFor, type RangeInput } from "../src/index.ts";

describe("dates said in words", () => {
  // A Tuesday.
  const today = "2026-03-10";
  const cases: [RangeInput, string, string][] = [
    [{ from: "2025-02-03", to: "2025-03-04" }, "2025-02-03", "2025-03-04"],
    [{ last: 1, unit: "month" }, "2026-03-01", "2026-03-31"],
    [{ last: 1, unit: "month", until: "today" }, "2026-03-01", "2026-03-10"],
    [{ last: 1, unit: "month", until: "last" }, "2026-02-01", "2026-02-28"],
    [{ last: 3, unit: "month", until: "last" }, "2025-12-01", "2026-02-28"],
    [{ last: 30, unit: "day" }, "2026-02-09", "2026-03-10"],
    [{ last: 30, unit: "day", until: "today" }, "2026-02-09", "2026-03-10"],
    [{ last: 7, unit: "day", until: "last" }, "2026-03-03", "2026-03-09"],
    [{ last: 1, unit: "week" }, "2026-03-09", "2026-03-15"],
    [{ last: 2, unit: "week", until: "today" }, "2026-03-02", "2026-03-10"],
    [{ last: 2, unit: "week", until: "last" }, "2026-02-23", "2026-03-08"],
    [{ last: 1, unit: "year", until: "today" }, "2026-01-01", "2026-03-10"],
    [{ last: 2, unit: "year", until: "last" }, "2024-01-01", "2025-12-31"],
  ];
  it.each(cases)("%j", (range, from, to) => {
    expect(resolveRange(range, today)).toEqual({ from, to });
  });
});

describe("ways to show an answer", () => {
  const shows = (measure: string, groupBy: string[], compare?: string) =>
    showsFor({ measure, groupBy, compare });
  it("offers what suits the question, best first", () => {
    expect(shows("spending", [])).toEqual(["figure"]);
    expect(shows("spending", ["category"])).toEqual(["bars", "donut", "table"]);
    expect(shows("spending", ["month"])).toEqual(["bars", "line", "table"]);
    expect(shows("spending", ["month", "category"])).toEqual([
      "bars",
      "line",
      "table",
    ]);
  });
  it("leaves out what would mislead", () => {
    // Tags overlap, and money in and out is not a whole with parts.
    expect(shows("spending", ["tag"])).not.toContain("donut");
    expect(shows("spending", ["month", "tag"])).toEqual(["line", "table"]);
    expect(shows("net", ["category"])).not.toContain("donut");
    expect(shows("spending", ["category"], "last-year")).not.toContain("donut");
    expect(shows("spending", ["month", "category"], "last-year")).toEqual([
      "table",
    ]);
    expect(shows("spending", ["category", "account"])).toEqual(["table"]);
  });
});
