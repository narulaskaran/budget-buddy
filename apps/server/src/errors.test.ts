import { expect, test } from "vitest";
import { fieldErrors } from "./errors.ts";

test("validation messages use issue codes, not Zod text", () => {
  expect(
    fieldErrors([
      {
        path: ["limit"],
        code: "too_big",
        maximum: 100,
        inclusive: true,
        message: "Too big: expected number to be <=100",
      },
    ]),
  ).toEqual({ limit: "limit must be at most 100." });
  expect(
    fieldErrors([
      {
        path: ["limit"],
        code: "invalid_type",
        expected: "number",
        message: "Invalid input: expected number, received string",
      },
    ]),
  ).toEqual({ limit: "limit must be a number." });
  expect(
    fieldErrors([
      {
        path: ["cursor"],
        code: "invalid_format",
        message: "Invalid string",
      },
    ]),
  ).toEqual({ cursor: "Enter a valid cursor." });
});
