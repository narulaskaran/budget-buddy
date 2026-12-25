import { expect, test } from "vitest";
import type { Category } from "@/types";
import {
  bankWords,
  doubtWords,
  guessOf,
  guessWords,
  otherWord,
} from "./question.ts";

const pay: Category = {
  id: "pay",
  name: "Pay",
  emoji: "💼",
  color: 1,
  type: "income",
};
const find = (id: string) => (id === "pay" ? pay : null);
const given = {
  type: "income",
  typeConfidence: 0.914,
  categoryId: "pay",
  categoryConfidence: 0.5,
} as const;

test("a guess is a type and a category of that type", () => {
  const guess = guessOf(given, false, find)!;
  expect(guess).toEqual({ type: "income", sure: 0.914, category: pay });
  // Once the type is not in doubt, how sure it is speaks of the category.
  expect(guessOf(given, true, find)!.sure).toBe(0.5);
  expect(guessWords(guess, 5000)).toBe("Probably income, under Pay · 91% sure");
  expect(doubtWords(guess)).toBe("Looks like income, under Pay · 91% sure");
  expect(otherWord(5000, guess)).toBe("Income");
  expect(otherWord(5000)).toBe("Someone else");
});

test("a category of another type is never part of it", () => {
  const spending = guessOf({ ...given, type: "regular" }, false, find)!;
  expect(spending.category).toBeUndefined();
  expect(guessWords(spending, -5000)).toBe("Probably spending · 91% sure");
  const own = guessOf(
    { ...given, type: "transfer", categoryId: null },
    false,
    find,
  )!;
  expect(guessWords(own, -5000)).toBe("Probably your own account · 91% sure");
  expect(doubtWords(own)).toBe("Looks like a transfer · 91% sure");
  expect(guessOf(null, false, find)).toBeUndefined();
});

test("the bank's words are shown only when they add something", () => {
  expect(bankWords("ACH credit", "ACH  CREDIT", ["ach credit"])).toBe(
    undefined,
  );
  expect(bankWords("ACH credit", "", [])).toBe(undefined);
  expect(bankWords("Payer", "ACH CREDIT 0042", ["Example Payroll"])).toBe(
    "ACH CREDIT 0042 · Example Payroll",
  );
});
