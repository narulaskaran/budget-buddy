import { expect, test } from "vitest";
import { csvLine, csvText, decimal } from "../src/index.ts";

test("cents are plain decimals, whatever their size or sign", () => {
  for (const [cents, text] of [
    [0, "0.00"],
    [-0, "0.00"],
    [5, "0.05"],
    [-5, "-0.05"],
    [-123450, "-1234.50"],
    [9007199254740991, "90071992547409.91"],
  ] as const)
    expect(decimal(cents)).toBe(text);
  expect(() => decimal(1.5)).toThrow();
});

test("text can't become a formula, and quotes, commas and lines survive", () => {
  for (const text of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "\r=1", "＝1"])
    expect(csvText(text)).toBe(`'${text}`);
  for (const text of ["Cafe", "1 = 1", "", "Ben & Jerry's"])
    expect(csvText(text)).toBe(text);
  expect(csvLine(['a "b"', "c,d", "e\nf", "é"])).toBe(
    '"a ""b""","c,d","e\nf",é\r\n',
  );
});
