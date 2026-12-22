// The household's one-off and yearly purchases, and the money it moves between
// its own accounts. Together with household.ts, the whole story.
import type { AccountKey } from "./accounts.ts";
import { ROOMMATE_SINCE, type Price } from "./household.ts";

export interface Purchase {
  account: AccountKey;
  merchant: string;
  category: string;
  cents: number;
  refunds?: [afterDays: number, cents: number][];
}

/** Things that come round once a year, by calendar month. */
export const yearly: (Purchase & { month: number; day: number })[] = [
  {
    month: 3,
    day: 14,
    account: "checking",
    merchant: "Tax Refund",
    category: "INCOME/TAX_REFUND",
    cents: 1_180_00,
  },
  {
    month: 5,
    day: 9,
    account: "travel",
    merchant: "Skyline Airlines",
    category: "TRAVEL/FLIGHTS",
    cents: -468_00,
  },
  {
    month: 7,
    day: 11,
    account: "travel",
    merchant: "Lakeside Cabins",
    category: "TRAVEL/LODGING",
    cents: -820_00,
  },
  {
    month: 9,
    day: 22,
    account: "everyday",
    merchant: "Family Doctor",
    category: "MEDICAL/PRIMARY_CARE",
    cents: -135_00,
  },
  {
    month: 11,
    day: 27,
    account: "everyday",
    merchant: "Electronics Store",
    category: "GENERAL_MERCHANDISE/ELECTRONICS",
    cents: -279_00,
  },
  {
    month: 12,
    day: 9,
    account: "everyday",
    merchant: "Gift Shop",
    category: "GENERAL_MERCHANDISE/GIFTS_AND_NOVELTIES",
    cents: -212_00,
  },
  {
    month: 12,
    day: 17,
    account: "travel",
    merchant: "Rail Tickets",
    category: "TRAVEL/OTHER_TRAVEL",
    cents: -164_00,
  },
];

export const oneOffs: (Purchase & { monthsAgo: number; day: number })[] = [
  // Refunded in full.
  {
    monthsAgo: 16,
    day: 4,
    account: "everyday",
    merchant: "Shoe Outlet",
    category: "GENERAL_MERCHANDISE/CLOTHING_AND_ACCESSORIES",
    cents: -89_00,
    refunds: [[9, 89_00]],
  },
  // Partly refunded.
  {
    monthsAgo: 10,
    day: 8,
    account: "everyday",
    merchant: "Department Store",
    category: "GENERAL_MERCHANDISE/DEPARTMENT_STORES",
    cents: -164_50,
    refunds: [[13, 42_00]],
  },
  // Several refunds for one order.
  {
    monthsAgo: 3,
    day: 3,
    account: "everyday",
    merchant: "Home Supplies",
    category: "HOME_IMPROVEMENT/HARDWARE",
    cents: -236_40,
    refunds: [
      [6, 31_50],
      [19, 64_00],
    ],
  },
  {
    monthsAgo: 19,
    day: 16,
    account: "everyday",
    merchant: "Furniture Store",
    category: "HOME_IMPROVEMENT/FURNITURE",
    cents: -640_00,
  },
  // Furnishing the spare room before the roommate moved in.
  {
    monthsAgo: ROOMMATE_SINCE + 3,
    day: 15,
    account: "everyday",
    merchant: "Furniture Store",
    category: "HOME_IMPROVEMENT/FURNITURE",
    cents: -385_00,
  },
  // A week abroad, paid from the euro wallet.
  {
    monthsAgo: 7,
    day: 10,
    account: "wallet",
    merchant: "Station Kiosk",
    category: "FOOD_AND_DRINK/OTHER_FOOD_AND_DRINK",
    cents: -12_60,
  },
  {
    monthsAgo: 7,
    day: 11,
    account: "wallet",
    merchant: "Old Town Cafe",
    category: "FOOD_AND_DRINK/RESTAURANT",
    cents: -38_40,
  },
  {
    monthsAgo: 7,
    day: 13,
    account: "wallet",
    merchant: "City Museum",
    category: "ENTERTAINMENT/SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS",
    cents: -24_00,
  },
  // Money to and from people, which the bank calls transfers: nothing to pair.
  {
    monthsAgo: 13,
    day: 17,
    account: "checking",
    merchant: "Person-to-person payment",
    category: "TRANSFER_OUT/ACCOUNT_TRANSFER",
    cents: -30_00,
  },
  {
    monthsAgo: 3,
    day: 19,
    account: "checking",
    merchant: "Person-to-person payment",
    category: "TRANSFER_OUT/ACCOUNT_TRANSFER",
    cents: -54_00,
  },
  {
    monthsAgo: 1,
    day: 13,
    account: "checking",
    merchant: "Person-to-person payment",
    category: "TRANSFER_IN/ACCOUNT_TRANSFER",
    cents: 78_00,
  },
];

/** Pay arrives on the 15th and the last day, or the Friday before. */
export const salary = {
  merchant: "Employer Payroll",
  price: [2_720_00, [14, 2_900_00]] as Price,
};

/** Checking to savings on the 4th. More once the rent is shared. */
export const saving = {
  day: 4,
  price: [1_100_00, [14, 1_600_00], [ROOMMATE_SINCE, 2_700_00]] as Price,
};

/** Once, from savings into the brokerage, by the household's own choice. */
export const lumpSum = { monthsAgo: 8, day: 8, cents: 2_000_00 };

/** Savings back to checking before the summer holiday, by calendar month. */
export const holidayFund = { month: 7, day: 6, cents: 1_200_00 };

/** Savings interest a year, in hundredths of a percent. */
export const SAVINGS_RATE_BP = 350;

/** A card's balance on the 1st is paid from checking on the 9th. */
export const CARD_STATEMENT_DAY = 1;
export const CARD_PAYMENT_DAY = 9;
export const cards: AccountKey[] = ["everyday", "travel"];
