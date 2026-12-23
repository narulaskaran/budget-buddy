// What a payment between friends was for, from the few words they wrote.

/** The first that fits wins, so what says more comes first. */
const WORDS: [RegExp, string][] = [
  [/\brent\b/, "RENT_AND_UTILITIES_RENT"],
  [
    /\b(electric|electricity|con ?ed|gas bill)\b/,
    "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY",
  ],
  [/\b(internet|wi ?fi)\b/, "RENT_AND_UTILITIES_INTERNET_AND_CABLE"],
  [/\bwater bill\b/, "RENT_AND_UTILITIES_WATER"],
  [/\butilit(y|ies)\b/, "RENT_AND_UTILITIES_OTHER_UTILITIES"],
  [/\bgift\b|🎁/u, "GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES"],
  [/\bgrocer(y|ies)\b|🛒/u, "FOOD_AND_DRINK_GROCERIES"],
  [
    /\b(uber|ubered|lyft|cab|taxi)\b|🚕|🚖/u,
    "TRANSPORTATION_TAXIS_AND_RIDE_SHARES",
  ],
  [/\b(flights?|airfare)\b|✈/u, "TRAVEL_FLIGHTS"],
  [/\b(airbnb|hotel|hostel)\b|🏨/u, "TRAVEL_LODGING"],
  [
    /\b(dinner|lunch|brunch|breakfast|meal|food|restaurant|diner|pizza|ramen|noodles?|sushi|thai|korean|indian|chinese|mexican|ethiopian|bbq|tacos?|taqueria|burgers?|sandwich|halal|dumplings?|momos?|chicken|bakery|pastr(y|ies)|ice cream|dessert)\b|[🍕🍜🍣🥟🍔🌮🌯🥪🍝🍱🥘🍛🍦🥡🍽]/u,
    "FOOD_AND_DRINK_RESTAURANT",
  ],
  [
    /\b(drinks?|beers?|wine|cocktails?|happy hour|hh|shots|bars?|pub|brewery|mimosas?)\b|[🍺🍻🍷🍸🍹🥂🍾]/u,
    "FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR",
  ],
  [
    /\b(coffee|latte|matcha|cafe|espresso|boba|smoothie)\b|[☕🍵🧋]/u,
    "FOOD_AND_DRINK_COFFEE",
  ],
  [
    /\b(tickets?|tix|concert|karaoke|bowling|golf|movies?|theat(er|re))\b|[🎟🎫🎤🎳]/u,
    "ENTERTAINMENT_OTHER_ENTERTAINMENT",
  ],
];

/** Lower case without accents or punctuation, so that spellings compare. */
export const noteKey = (note: string): string =>
  note
    .normalize("NFKD")
    .replace(/[\p{M}'’]/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}]+/gu, " ")
    .trim();

/** The bank's own category for what the note says, if its words say it. */
export function noteCategory(note: string): string | undefined {
  const text = noteKey(note);
  return WORDS.find(([words]) => words.test(text))?.[1];
}

const SMALL = new Set(["the", "of", "and", "at", "a", "tst", "sq"]);
const words = (text: string) =>
  noteKey(text)
    .split(" ")
    .filter((word) => word && !SMALL.has(word));

/**
 * Whether the note names this shop: by the first two words of the shop's name,
 * or, for a name of one word, by saying nothing else.
 */
export function noteNames(note: string, merchant: string): boolean {
  const name = words(merchant).slice(0, 2);
  if (!name.length || name.join("").length < 4) return false;
  const said = words(note);
  return name.length === 1
    ? said.length === 1 && said[0] === name[0]
    : ` ${said.join(" ")} `.includes(` ${name.join(" ")} `);
}
