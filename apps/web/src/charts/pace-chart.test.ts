import { expect, test } from "vitest";
import { todayLabel } from "./pace-chart.tsx";

test("today's label keeps clear of the pace's name", () => {
  // Room for both.
  expect(todayLabel(900, 10, 31, 90000, [300000, 280000])).toEqual({
    position: "top",
    align: "center",
  });
  // Late in the month it ends at the point.
  expect(todayLabel(900, 23, 31, 276000, [304000, 311000])).toEqual({
    position: "top",
    align: "right",
  });
  // With no room beside it, it goes under, unless the two are far apart.
  expect(todayLabel(900, 30, 31, 300000, [304000, 311000]).position).toBe(
    "bottom",
  );
  expect(todayLabel(900, 30, 31, 100000, [304000, 110000]).position).toBe(
    "top",
  );
  expect(todayLabel(900, 31, 31, 100000, []).align).toBe("right");
});
