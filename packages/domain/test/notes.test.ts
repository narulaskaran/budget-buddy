import { expect, test } from "vitest";
import { noteCategory, noteKey, noteNames } from "../src/index.ts";

test("a note's words say what it was for", () => {
  for (const [note, category] of [
    ["Rent for next month", "RENT_AND_UTILITIES_RENT"],
    ["Electric ⚡️ May", "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY"],
    ["Wi-Fi", "RENT_AND_UTILITIES_INTERNET_AND_CABLE"],
    ["Dinner!", "FOOD_AND_DRINK_RESTAURANT"],
    ["🍜", "FOOD_AND_DRINK_RESTAURANT"],
    ["Thai drinks", "FOOD_AND_DRINK_RESTAURANT"],
    ["🍺", "FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR"],
    ["Happy Hour", "FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR"],
    ["☕️", "FOOD_AND_DRINK_COFFEE"],
    ["you definitely ubered", "TRANSPORTATION_TAXIS_AND_RIDE_SHARES"],
    ["birthday gift", "GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES"],
    // Words inside other words say nothing.
    ["Parental currents", undefined],
    ["Barbara", undefined],
    ["Cash", undefined],
    ["", undefined],
  ] as const)
    expect(noteCategory(note), note).toBe(category);
});

test("spellings of one note compare", () => {
  expect(noteKey(" Café+Rosé’s -  2! ")).toBe("cafe roses 2");
  expect(noteKey("!!")).toBe("");
});

test("a note names a shop by its first two words, or by saying only its name", () => {
  expect(noteNames("Blue+Heron+Diner+-+Alex", "The Blue Heron NYC")).toBe(true);
  expect(noteNames("Heron blue", "Blue Heron")).toBe(false);
  expect(noteNames("Blue Heronry", "Blue Heron")).toBe(false);
  expect(noteNames("Sprout!", "SPROUT")).toBe(true);
  expect(noteNames("Sprout cash", "Sprout")).toBe(false);
  expect(noteNames("ab", "AB")).toBe(false);
  expect(noteNames("the", "The")).toBe(false);
});
