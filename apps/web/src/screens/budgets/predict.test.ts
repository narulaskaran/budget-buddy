import { expect, test } from "vitest";
import { predict } from "./predict.ts";

const line = {
  budgeted: true,
  budgetCents: 40000,
  rolloverInCents: 7000,
  effectiveCents: 47000,
  netSpendCents: 33000,
  leftCents: 14000,
  source: "from-now-on" as const,
  rolloverStartMonth: "2026-01",
};

test("the amount, the total and what is left change together", () => {
  expect(predict(line, { amountCents: 20000 })).toMatchObject({
    budgetCents: 20000,
    effectiveCents: 27000,
    leftCents: -6000,
  });
  for (const rollover of ["off", "reset"] as const)
    expect(predict(line, { rollover })).toMatchObject({
      rolloverInCents: 0,
      effectiveCents: 40000,
      leftCents: 7000,
    });
  expect(predict(line, { rollover: "off" }).rolloverStartMonth).toBeNull();
});

test("a month with its own amount keeps it through from now on", () => {
  const own = { ...line, source: "this-month" as const };
  expect(
    predict(own, { amountCents: 100, scope: "from-now-on" }),
  ).toMatchObject({ budgetCents: 40000, leftCents: 14000 });
});
