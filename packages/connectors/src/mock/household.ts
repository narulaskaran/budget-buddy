// What the demo household pays and buys as a matter of course: one person who
// works, rents, and takes in a roommate. Money is integer cents, money in
// positive. Categories are Plaid's, written PRIMARY/DETAIL. "monthsAgo" counts
// calendar months back from today's month; 0 is this one.
import type { AccountKey } from "./accounts.ts";

/** An amount that changes: the last step at or after its month wins. */
export type Price = [
  cents: number,
  ...changes: [monthsAgo: number, to: number][],
];

export interface Bill {
  account: AccountKey;
  merchant: string;
  category: string;
  day: number;
  price: Price;
  /** Months of the year (1-12) that cost more, such as heating. */
  peak?: { months: number[]; extraCents: number };
  /** Varies by up to this much either way. */
  varyCents?: number;
  /** Only from this many months ago onwards. */
  since?: number;
}

export const ROOMMATE_SINCE = 5;
export const RENT: Price = [-2_150_00, [11, -2_260_00]];

export const bills: Bill[] = [
  {
    account: "checking",
    merchant: "Apartment Rent",
    category: "RENT_AND_UTILITIES/RENT",
    day: 1,
    price: RENT,
  },
  // The roommate's half arrives the day after the rent goes out.
  {
    account: "checking",
    merchant: "Roommate",
    category: "TRANSFER_IN/ACCOUNT_TRANSFER",
    day: 2,
    price: [1_130_00],
    since: ROOMMATE_SINCE,
  },
  {
    account: "checking",
    merchant: "Power Company",
    category: "RENT_AND_UTILITIES/GAS_AND_ELECTRICITY",
    day: 5,
    price: [-68_00],
    peak: { months: [1, 2, 7, 8, 12], extraCents: -62_00 },
    varyCents: 14_00,
  },
  {
    account: "checking",
    merchant: "Internet Provider",
    category: "RENT_AND_UTILITIES/INTERNET_AND_CABLE",
    day: 7,
    price: [-65_00, [9, -72_00]],
  },
  {
    account: "checking",
    merchant: "Phone Carrier",
    category: "RENT_AND_UTILITIES/TELEPHONE",
    day: 18,
    price: [-45_00],
  },
  {
    account: "checking",
    merchant: "Renters Insurance",
    category: "GENERAL_SERVICES/INSURANCE",
    day: 20,
    price: [-17_50],
  },
  {
    account: "checking",
    merchant: "City Transit Pass",
    category: "TRANSPORTATION/PUBLIC_TRANSIT",
    day: 3,
    price: [-96_00],
  },
  {
    account: "checking",
    merchant: "Student Loan Payment",
    category: "LOAN_PAYMENTS/STUDENT_LOAN_PAYMENT",
    day: 12,
    price: [-285_00],
  },
  {
    account: "loan",
    merchant: "Student Loan Payment",
    category: "LOAN_PAYMENTS/STUDENT_LOAN_PAYMENT",
    day: 12,
    price: [285_00],
  },
  {
    account: "everyday",
    merchant: "Film Streaming",
    category: "ENTERTAINMENT/TV_AND_MOVIES",
    day: 6,
    price: [-13_99, [15, -15_49], [4, -17_99]],
  },
  {
    account: "everyday",
    merchant: "Music Streaming",
    category: "ENTERTAINMENT/MUSIC_AND_AUDIO",
    day: 14,
    price: [-10_99],
  },
  {
    account: "everyday",
    merchant: "Community Gym",
    category: "PERSONAL_CARE/GYMS_AND_FITNESS_CENTERS",
    day: 2,
    price: [-39_00, [8, -44_00]],
  },
];

export interface Habit {
  account: AccountKey;
  merchant: string;
  category: string;
  /** Days of the week it can happen; 0 is Sunday. */
  weekdays: number[];
  chance: number;
  cents: readonly [number, number];
}

export const habits: Habit[] = [
  // The merchant with many visits.
  {
    account: "everyday",
    merchant: "Corner Coffee",
    category: "FOOD_AND_DRINK/COFFEE",
    weekdays: [1, 2, 3, 4, 5],
    chance: 0.7,
    cents: [-7_25, -4_25],
  },
  {
    account: "everyday",
    merchant: "Neighborhood Grocer",
    category: "FOOD_AND_DRINK/GROCERIES",
    weekdays: [6],
    chance: 0.95,
    cents: [-118_00, -64_00],
  },
  {
    account: "everyday",
    merchant: "Neighborhood Grocer",
    category: "FOOD_AND_DRINK/GROCERIES",
    weekdays: [3],
    chance: 0.5,
    cents: [-38_00, -16_00],
  },
  // Restaurant amounts include the tip.
  {
    account: "everyday",
    merchant: "Noodle House",
    category: "FOOD_AND_DRINK/RESTAURANT",
    weekdays: [5],
    chance: 0.8,
    cents: [-52_00, -28_00],
  },
  {
    account: "everyday",
    merchant: "Taco Counter",
    category: "FOOD_AND_DRINK/RESTAURANT",
    weekdays: [2, 0],
    chance: 0.35,
    cents: [-26_00, -13_00],
  },
  {
    account: "everyday",
    merchant: "Corner Pharmacy",
    category: "MEDICAL/PHARMACIES_AND_SUPPLEMENTS",
    weekdays: [4],
    chance: 0.3,
    cents: [-44_00, -9_00],
  },
  // Mixed baskets: the purchases worth splitting.
  {
    account: "everyday",
    merchant: "Warehouse Club",
    category: "GENERAL_MERCHANDISE/SUPERSTORES",
    weekdays: [0],
    chance: 0.25,
    cents: [-210_00, -130_00],
  },
  {
    account: "travel",
    merchant: "Fuel Station",
    category: "TRANSPORTATION/GAS",
    weekdays: [6],
    chance: 0.3,
    cents: [-48_00, -31_00],
  },
];
