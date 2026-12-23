import { describe, expect, test } from "vitest";
import { budgetStatus, isTouch } from "./budget.ts";
import { dueIn, parseDate, relativeDay, shortDate } from "./date.ts";
import {
  compactMoney,
  fieldText,
  formatMoney,
  parseCents,
  spokenMoney,
} from "./money.ts";
import { presets } from "./range.ts";

describe("money", () => {
  test.each([
    [-13000, "flow", "$130.00"],
    [2500, "flow", "+$25.00"],
    [-200000, "balance", "−$2,000.00"],
    [200000, "balance", "$2,000.00"],
    [4000, "delta", "+$40.00"],
    [-4000, "delta", "−$40.00"],
    [0, "delta", "$0.00"],
    [-5, "balance", "−$0.05"],
    [123456789012, "balance", "$1,234,567,890.12"],
  ] as const)("%i as %s", (cents, kind, text) => {
    expect(formatMoney(cents, kind)).toBe(text);
  });

  test("headlines drop only a zero", () => {
    expect(formatMoney(59500, "balance", "auto")).toBe("$595");
    expect(formatMoney(29032, "balance", "auto")).toBe("$290.32");
  });

  test("unknown is never zero", () => {
    expect(formatMoney(null)).toBe("—");
    expect(spokenMoney(null, "balance")).toBe("unknown amount");
  });

  test("refuses fractions of a cent", () => {
    expect(() => formatMoney(0.5)).toThrow();
  });

  test("direction is spoken in words", () => {
    expect(spokenMoney(-13000, "flow")).toBe("spent $130.00");
    expect(spokenMoney(2500, "flow")).toBe("received $25.00");
    expect(spokenMoney(0, "flow")).toBe("spent $0.00");
    expect(spokenMoney(-200000, "balance")).toBe("minus $2,000.00");
    expect(spokenMoney(200000, "balance")).toBe("$2,000.00");
    expect(spokenMoney(0, "balance")).toBe("$0.00");
    expect(spokenMoney(-4000, "delta")).toBe("minus $40.00");
    expect(spokenMoney(4000, "delta")).toBe("plus $40.00");
    expect(spokenMoney(0, "delta")).toBe("$0.00");
  });

  test.each([
    [90000, "$900"],
    [120000, "$1.2k"],
    [300000000, "$3M"],
    [-50000, "−$500"],
    [0, "$0"],
    [-1, "$0"],
    [-50, "−$1"],
    [99949, "$999"],
    [99999, "$1k"],
    [-99950, "−$1k"],
    [99994999, "$999.9k"],
    [99995000, "$1M"],
    [125000000, "$1.3M"],
  ])("compact %i", (cents, text) => {
    expect(compactMoney(cents)).toBe(text);
  });

  test("compact refuses what is not whole cents", () => {
    for (const bad of [NaN, Infinity, 0.5])
      expect(() => compactMoney(bad)).toThrow();
  });

  test("a money field starts with a plain magnitude", () => {
    expect(fieldText(30000)).toBe("300.00");
    expect(fieldText(5)).toBe("0.05");
    // Grouped like everything else, and read back to the same cents.
    expect(fieldText(123456789)).toBe("1,234,567.89");
    expect(parseCents(fieldText(123456789))).toBe(123456789);
    for (const bad of [-100, 0.5, NaN]) expect(() => fieldText(bad)).toThrow();
  });

  test("typed amounts become cents without floating point", () => {
    expect(parseCents("19.99")).toBe(1999);
    expect(parseCents("1,234.5")).toBe(123450);
    expect(parseCents(".5")).toBe(50);
    expect(parseCents("$1,234.5")).toBe(123450);
    for (const bad of ["", ".", "-1", "1.234", "12,34", "abc"])
      expect(parseCents(bad)).toBeNull();
  });
});

describe("dates", () => {
  test("are calendar dates in every timezone", () => {
    expect(shortDate("2026-03-01")).toBe("Mar 1");
    expect(relativeDay("2026-03-09", "2026-03-10")).toBe("Yesterday");
    expect(dueIn("2026-03-14", "2026-03-10")).toBe("in 4 days");
  });

  test("impossible dates are refused, not rolled over", () => {
    for (const bad of [
      "2026-02-30",
      "2026-02-29",
      "2026-04-31",
      "2026-13-01",
      "2026-00-10",
      "2026-01-00",
      "2026-1-05",
      "2026-01-05T00:00",
      "",
    ])
      expect(() => parseDate(bad), bad).toThrow("Not a YYYY-MM-DD date");
    expect(shortDate("2028-02-29")).toBe("Feb 29");
    expect(parseDate("1970-01-01").getTime()).toBe(0);
  });

  test("preset ranges cross month and year ends", () => {
    const ranges = Object.fromEntries(
      presets("2026-01-10").map((p) => [p.label, p.range]),
    );
    expect(ranges["Last month"]).toEqual({
      from: "2025-12-01",
      to: "2025-12-31",
    });
    expect(ranges["Last 30 days"]).toEqual({
      from: "2025-12-12",
      to: "2026-01-10",
    });
    expect(ranges["Last 12 months"]!.from).toBe("2025-02-01");
  });
});

describe("budget status", () => {
  const month = { day: 10, daysInMonth: 31 };
  const status = (
    spentCents: number,
    budgetCents: number | null,
    rolloverCents?: number,
  ) =>
    budgetStatus({ spentCents, budgetCents, rolloverCents, ...month }).status;

  test("over, near, running ahead, fine and unbudgeted", () => {
    expect(status(5001, 5000)).toBe("over");
    expect(status(5000, 5000)).toBe("used");
    expect(status(4999, 5000)).toBe("near");
    expect(status(5500, 5000, 500)).toBe("used");
    expect(status(8500, 10000)).toBe("near");
    expect(status(12140, 30000)).toBe("fast");
    expect(status(3000, 30000)).toBe("ok");
    expect(status(100, null)).toBe("unbudgeted");
    expect(status(0, 0)).toBe("ok");
  });

  test("what is still expected counts", () => {
    const of = (spentCents: number, expectedCents: number) =>
      budgetStatus({ spentCents, expectedCents, budgetCents: 5000, ...month });
    // Over only until the payback comes.
    expect(of(9000, -4000)).toMatchObject({ status: "used", left: 0 });
    expect(of(9500, -4000)).toMatchObject({ status: "over", left: -500 });
    expect(of(0, 5000)).toMatchObject({ status: "used", left: 0 });
    expect(of(1000, 4500)).toMatchObject({ status: "over", left: -500 });
    // A bill to come takes room, so little is left to pace what is chosen by.
    expect(of(100, 4500)).toMatchObject({ status: "ok", left: 400 });
    expect(of(300, 4500)).toMatchObject({ status: "fast", left: 200 });
  });

  test("a paid bill has no pace, and what is spent beside it does", () => {
    const of = (
      spentCents: number,
      billsPaidCents: number,
      expectedCents = 0,
      budgetCents = 10000,
    ) =>
      budgetStatus({
        spentCents,
        billsPaidCents,
        expectedCents,
        budgetCents,
        ...month,
      }).status;
    expect(of(9000, 9000)).toBe("ok");
    expect(of(10000, 10000)).toBe("used");
    expect(of(10001, 10001)).toBe("over");
    // A shared bill, before and after the other half arrives.
    expect(of(16000, 16000, -8000)).toBe("ok");
    expect(of(8000, 8000)).toBe("ok");
    // $20 is left for ten days in 31: $6.45 by now.
    expect(of(8645, 8000, 0, 10000)).toBe("near");
    expect(of(5645, 5000, 0, 7000)).toBe("ok");
    expect(of(5646, 5000, 0, 7000)).toBe("fast");
  });

  test("rollover moves the limit both ways", () => {
    expect(status(9000, 10000, 5000)).toBe("fast");
    expect(status(9000, 10000, -2000)).toBe("over");
  });
});

test("a gap is only a touch within a twentieth of the month's allowance", () => {
  expect(isTouch(5_000, 100_000)).toBe(true);
  expect(isTouch(-5_000, 100_000)).toBe(true);
  expect(isTouch(5_001, 100_000)).toBe(false);
  expect(isTouch(1, null)).toBe(false);
});
