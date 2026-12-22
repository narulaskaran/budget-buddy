import { describe, expect, test } from "vitest";
import { budgetStatus } from "./budget.ts";
import { dueIn, relativeDay, shortDate } from "./date.ts";
import { compactMoney, formatMoney, parseCents, spokenMoney } from "./money.ts";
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
    expect(spokenMoney(-4000, "delta")).toBe("minus $40.00");
  });

  test.each([
    [90000, "$900"],
    [120000, "$1.2k"],
    [300000000, "$3M"],
    [-50000, "−$500"],
  ])("compact %i", (cents, text) => {
    expect(compactMoney(cents)).toBe(text);
  });

  test("typed amounts become cents without floating point", () => {
    expect(parseCents("19.99")).toBe(1999);
    expect(parseCents("1,234.5")).toBe(123450);
    expect(parseCents(".5")).toBe(50);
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
    expect(status(5000, 5000)).toBe("near");
    expect(status(8500, 10000)).toBe("near");
    expect(status(12140, 30000)).toBe("fast");
    expect(status(3000, 30000)).toBe("ok");
    expect(status(100, null)).toBe("unbudgeted");
    expect(status(0, 0)).toBe("ok");
  });

  test("rollover moves the limit both ways", () => {
    expect(status(9000, 10000, 5000)).toBe("fast");
    expect(status(9000, 10000, -2000)).toBe("over");
  });
});
