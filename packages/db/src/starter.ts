// Starter groups and categories from Plaid's personal-finance taxonomy, with
// friendlier names. Seeded once on a database that has never had a category.
// A later start does not put back anything the user deleted.
import type { TransactionType } from "@budget-buddy/domain";
import { randomUUIDv7 } from "node:crypto";
import type { Db } from "./database.ts";
import { write } from "./database.ts";

export type StarterCategory = {
  key: string;
  name: string;
  emoji: string;
  colour: string;
  plaid: readonly string[];
};

export type StarterGroup = {
  key: string;
  name: string;
  /** Spending, unless it says otherwise. */
  type?: TransactionType;
  emoji: string;
  colour: string;
  plaid: readonly string[];
  categories: readonly StarterCategory[];
};

export const STARTER_GROUPS: readonly StarterGroup[] = [
  {
    key: "income",
    type: "income",
    name: "Income",
    emoji: "💵",
    colour: "#2F9E44",
    plaid: ["INCOME"],
    categories: [
      {
        key: "pay",
        name: "Pay",
        emoji: "💼",
        colour: "#2F9E44",
        plaid: ["INCOME_WAGES", "INCOME_UNEMPLOYMENT", "INCOME_OTHER_INCOME"],
      },
      {
        key: "interest",
        name: "Interest and dividends",
        emoji: "📈",
        colour: "#37B24D",
        plaid: [
          "INCOME_INTEREST_EARNED",
          "INCOME_DIVIDENDS",
          "INCOME_RETIREMENT_PENSION",
        ],
      },
      {
        key: "tax-refund",
        name: "Tax refund",
        emoji: "🧾",
        colour: "#51CF66",
        plaid: ["INCOME_TAX_REFUND"],
      },
    ],
  },
  {
    key: "home",
    name: "Home",
    emoji: "🏠",
    colour: "#4C6EF5",
    plaid: ["RENT_AND_UTILITIES", "HOME_IMPROVEMENT"],
    categories: [
      {
        key: "rent",
        name: "Rent",
        emoji: "🔑",
        colour: "#4C6EF5",
        plaid: ["RENT_AND_UTILITIES_RENT"],
      },
      {
        key: "electric",
        name: "Electric and gas",
        emoji: "💡",
        colour: "#748FFC",
        plaid: ["RENT_AND_UTILITIES_GAS_AND_ELECTRICITY"],
      },
      {
        key: "water",
        name: "Water and waste",
        emoji: "🚰",
        colour: "#91A7FF",
        plaid: [
          "RENT_AND_UTILITIES_WATER",
          "RENT_AND_UTILITIES_SEWAGE_AND_WASTE_MANAGEMENT",
        ],
      },
      {
        key: "internet",
        name: "Internet and phone",
        emoji: "📶",
        colour: "#5C7CFA",
        plaid: [
          "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
          "RENT_AND_UTILITIES_TELEPHONE",
        ],
      },
      {
        key: "utilities-other",
        name: "Other utilities",
        emoji: "🔌",
        colour: "#364FC7",
        plaid: ["RENT_AND_UTILITIES_OTHER_UTILITIES"],
      },
      {
        key: "home-upkeep",
        name: "Home upkeep",
        emoji: "🛠️",
        colour: "#3B5BDB",
        plaid: [
          "HOME_IMPROVEMENT_HARDWARE",
          "HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE",
          "HOME_IMPROVEMENT_SECURITY",
          "HOME_IMPROVEMENT_OTHER_HOME_IMPROVEMENT",
        ],
      },
      {
        key: "furniture",
        name: "Furniture",
        emoji: "🛋️",
        colour: "#4263EB",
        plaid: ["HOME_IMPROVEMENT_FURNITURE"],
      },
    ],
  },
  {
    key: "food",
    name: "Food",
    emoji: "🍽️",
    colour: "#F08C00",
    plaid: ["FOOD_AND_DRINK"],
    categories: [
      {
        key: "groceries",
        name: "Groceries",
        emoji: "🛒",
        colour: "#F08C00",
        plaid: ["FOOD_AND_DRINK_GROCERIES"],
      },
      {
        key: "dining",
        name: "Restaurants",
        emoji: "🍴",
        colour: "#F59F00",
        plaid: ["FOOD_AND_DRINK_RESTAURANT"],
      },
      {
        key: "coffee",
        name: "Coffee",
        emoji: "☕",
        colour: "#E67700",
        plaid: ["FOOD_AND_DRINK_COFFEE"],
      },
      {
        key: "food-other",
        name: "Other food and drink",
        emoji: "🥤",
        colour: "#FF922B",
        plaid: [
          "FOOD_AND_DRINK_VENDING_MACHINES",
          "FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR",
          "FOOD_AND_DRINK_OTHER_FOOD_AND_DRINK",
        ],
      },
    ],
  },
  {
    key: "transport",
    name: "Getting around",
    emoji: "🚌",
    colour: "#1098AD",
    plaid: ["TRANSPORTATION"],
    categories: [
      {
        key: "gas",
        name: "Gas",
        emoji: "⛽",
        colour: "#1098AD",
        plaid: ["TRANSPORTATION_GAS"],
      },
      {
        key: "transit",
        name: "Transit",
        emoji: "🚆",
        colour: "#0C8599",
        plaid: [
          "TRANSPORTATION_PUBLIC_TRANSIT",
          "TRANSPORTATION_BIKES_AND_SCOOTERS",
        ],
      },
      {
        key: "rides",
        name: "Rides",
        emoji: "🚕",
        colour: "#15AABF",
        plaid: ["TRANSPORTATION_TAXIS_AND_RIDE_SHARES"],
      },
      {
        key: "parking",
        name: "Parking and tolls",
        emoji: "🅿️",
        colour: "#22B8CF",
        plaid: ["TRANSPORTATION_PARKING", "TRANSPORTATION_TOLLS"],
      },
      {
        key: "transport-other",
        name: "Other transport",
        emoji: "🚗",
        colour: "#0B7285",
        plaid: ["TRANSPORTATION_OTHER_TRANSPORTATION"],
      },
    ],
  },
  {
    key: "shopping",
    name: "Shopping",
    emoji: "🛍️",
    colour: "#AE3EC9",
    plaid: ["GENERAL_MERCHANDISE"],
    categories: [
      {
        key: "clothes",
        name: "Clothes",
        emoji: "👕",
        colour: "#AE3EC9",
        plaid: ["GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES"],
      },
      {
        key: "electronics",
        name: "Electronics",
        emoji: "💻",
        colour: "#9C36B5",
        plaid: ["GENERAL_MERCHANDISE_ELECTRONICS"],
      },
      {
        key: "household-goods",
        name: "Household goods",
        emoji: "🧴",
        colour: "#BE4BDB",
        plaid: [
          "GENERAL_MERCHANDISE_SUPERSTORES",
          "GENERAL_MERCHANDISE_DISCOUNT_STORES",
          "GENERAL_MERCHANDISE_DEPARTMENT_STORES",
          "GENERAL_MERCHANDISE_CONVENIENCE_STORES",
        ],
      },
      {
        key: "online",
        name: "Online shopping",
        emoji: "📦",
        colour: "#DA77F2",
        plaid: ["GENERAL_MERCHANDISE_ONLINE_MARKETPLACES"],
      },
      {
        key: "shopping-other",
        name: "Other shopping",
        emoji: "🏷️",
        colour: "#862E9C",
        plaid: [
          "GENERAL_MERCHANDISE_BOOKSTORES_AND_NEWSSTANDS",
          "GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES",
          "GENERAL_MERCHANDISE_OFFICE_SUPPLIES",
          "GENERAL_MERCHANDISE_PET_SUPPLIES",
          "GENERAL_MERCHANDISE_SPORTING_GOODS",
          "GENERAL_MERCHANDISE_TOBACCO_AND_VAPE",
          "GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE",
        ],
      },
    ],
  },
  {
    key: "health",
    name: "Health",
    emoji: "💊",
    colour: "#E03131",
    plaid: ["MEDICAL"],
    categories: [
      {
        key: "doctor",
        name: "Doctor",
        emoji: "🩺",
        colour: "#E03131",
        plaid: [
          "MEDICAL_PRIMARY_CARE",
          "MEDICAL_EYE_CARE",
          "MEDICAL_NURSING_CARE",
          "MEDICAL_OTHER_MEDICAL",
        ],
      },
      {
        key: "pharmacy",
        name: "Pharmacy",
        emoji: "💉",
        colour: "#F03E3E",
        plaid: ["MEDICAL_PHARMACIES_AND_SUPPLEMENTS"],
      },
      {
        key: "dentist",
        name: "Dentist",
        emoji: "🦷",
        colour: "#C92A2A",
        plaid: ["MEDICAL_DENTAL_CARE"],
      },
      {
        key: "vet",
        name: "Vet",
        emoji: "🐾",
        colour: "#FA5252",
        plaid: ["MEDICAL_VETERINARY_SERVICES"],
      },
    ],
  },
  {
    key: "personal",
    name: "Personal care",
    emoji: "💇",
    colour: "#D6336C",
    plaid: ["PERSONAL_CARE"],
    categories: [
      {
        key: "gym",
        name: "Gym",
        emoji: "🏋️",
        colour: "#D6336C",
        plaid: ["PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS"],
      },
      {
        key: "grooming",
        name: "Hair and beauty",
        emoji: "💅",
        colour: "#E64980",
        plaid: ["PERSONAL_CARE_HAIR_AND_BEAUTY"],
      },
      {
        key: "laundry",
        name: "Laundry",
        emoji: "🧺",
        colour: "#F06595",
        plaid: ["PERSONAL_CARE_LAUNDRY_AND_DRY_CLEANING"],
      },
      {
        key: "personal-other",
        name: "Other personal care",
        emoji: "🧼",
        colour: "#A61E4D",
        plaid: ["PERSONAL_CARE_OTHER_PERSONAL_CARE"],
      },
    ],
  },
  {
    key: "fun",
    name: "Fun",
    emoji: "🎬",
    colour: "#7048E8",
    plaid: ["ENTERTAINMENT"],
    categories: [
      {
        key: "streaming",
        name: "Streaming",
        emoji: "📺",
        colour: "#7048E8",
        plaid: ["ENTERTAINMENT_TV_AND_MOVIES", "ENTERTAINMENT_MUSIC_AND_AUDIO"],
      },
      {
        key: "games",
        name: "Games",
        emoji: "🎮",
        colour: "#7950F2",
        plaid: ["ENTERTAINMENT_VIDEO_GAMES"],
      },
      {
        key: "events",
        name: "Events",
        emoji: "🎟️",
        colour: "#9775FA",
        plaid: ["ENTERTAINMENT_SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS"],
      },
      {
        key: "fun-other",
        name: "Other fun",
        emoji: "🎲",
        colour: "#5F3DC4",
        plaid: [
          "ENTERTAINMENT_CASINOS_AND_GAMBLING",
          "ENTERTAINMENT_OTHER_ENTERTAINMENT",
        ],
      },
    ],
  },
  {
    key: "travel",
    name: "Travel",
    emoji: "✈️",
    colour: "#0CA678",
    plaid: ["TRAVEL"],
    categories: [
      {
        key: "flights",
        name: "Flights",
        emoji: "🛫",
        colour: "#0CA678",
        plaid: ["TRAVEL_FLIGHTS"],
      },
      {
        key: "lodging",
        name: "Lodging",
        emoji: "🏨",
        colour: "#12B886",
        plaid: ["TRAVEL_LODGING"],
      },
      {
        key: "rental-cars",
        name: "Rental cars",
        emoji: "🚙",
        colour: "#20C997",
        plaid: ["TRAVEL_RENTAL_CARS"],
      },
      {
        key: "travel-other",
        name: "Other travel",
        emoji: "🧳",
        colour: "#099268",
        plaid: ["TRAVEL_OTHER_TRAVEL"],
      },
    ],
  },
  {
    key: "services",
    name: "Services",
    emoji: "📎",
    colour: "#495057",
    plaid: ["GENERAL_SERVICES", "LOAN_PAYMENTS", "BANK_FEES"],
    categories: [
      {
        key: "insurance",
        name: "Insurance",
        emoji: "🛡️",
        colour: "#495057",
        plaid: ["GENERAL_SERVICES_INSURANCE"],
      },
      {
        key: "loans",
        name: "Loan payments",
        emoji: "🏦",
        colour: "#343A40",
        plaid: [
          "LOAN_PAYMENTS_CAR_PAYMENT",
          "LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT",
          "LOAN_PAYMENTS_MORTGAGE_PAYMENT",
          "LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT",
          "LOAN_PAYMENTS_OTHER_PAYMENT",
        ],
      },
      {
        key: "bank-fees",
        name: "Bank fees",
        emoji: "🏧",
        colour: "#868E96",
        plaid: [
          "BANK_FEES_ATM_FEES",
          "BANK_FEES_FOREIGN_TRANSACTION_FEES",
          "BANK_FEES_INSUFFICIENT_FUNDS",
          "BANK_FEES_INTEREST_CHARGE",
          "BANK_FEES_OVERDRAFT_FEES",
          "BANK_FEES_OTHER_BANK_FEES",
        ],
      },
      {
        key: "education",
        name: "Education",
        emoji: "📚",
        colour: "#495057",
        plaid: ["GENERAL_SERVICES_EDUCATION"],
      },
      {
        key: "childcare",
        name: "Childcare",
        emoji: "🧸",
        colour: "#ADB5BD",
        plaid: ["GENERAL_SERVICES_CHILDCARE"],
      },
      {
        key: "services-other",
        name: "Other services",
        emoji: "🧰",
        colour: "#6C757D",
        plaid: [
          "GENERAL_SERVICES_ACCOUNTING_AND_FINANCIAL_PLANNING",
          "GENERAL_SERVICES_AUTOMOTIVE",
          "GENERAL_SERVICES_CONSULTING_AND_LEGAL",
          "GENERAL_SERVICES_POSTAGE_AND_SHIPPING",
          "GENERAL_SERVICES_STORAGE",
          "GENERAL_SERVICES_OTHER_GENERAL_SERVICES",
        ],
      },
    ],
  },
  {
    key: "giving",
    name: "Giving and taxes",
    emoji: "🏛️",
    colour: "#868E96",
    plaid: ["GOVERNMENT_AND_NON_PROFIT"],
    categories: [
      {
        key: "donations",
        name: "Donations",
        emoji: "❤️",
        colour: "#868E96",
        plaid: ["GOVERNMENT_AND_NON_PROFIT_DONATIONS"],
      },
      {
        key: "taxes",
        name: "Taxes",
        emoji: "📑",
        colour: "#495057",
        plaid: ["GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT"],
      },
      {
        key: "government",
        name: "Government",
        emoji: "🏢",
        colour: "#ADB5BD",
        plaid: [
          "GOVERNMENT_AND_NON_PROFIT_GOVERNMENT_DEPARTMENTS_AND_AGENCIES",
          "GOVERNMENT_AND_NON_PROFIT_OTHER_GOVERNMENT_AND_NON_PROFIT",
        ],
      },
    ],
  },
  {
    key: "transfers",
    type: "transfer",
    name: "Transfers",
    emoji: "🔁",
    colour: "#ADB5BD",
    plaid: ["TRANSFER_IN", "TRANSFER_OUT"],
    categories: [
      {
        key: "account-transfer",
        name: "Account transfer",
        emoji: "↔️",
        colour: "#ADB5BD",
        plaid: [
          "TRANSFER_IN_ACCOUNT_TRANSFER",
          "TRANSFER_OUT_ACCOUNT_TRANSFER",
          "TRANSFER_IN_OTHER_TRANSFER_IN",
          "TRANSFER_OUT_OTHER_TRANSFER_OUT",
        ],
      },
      {
        key: "savings-transfer",
        name: "Savings",
        emoji: "🐷",
        colour: "#868E96",
        plaid: ["TRANSFER_IN_SAVINGS", "TRANSFER_OUT_SAVINGS"],
      },
      {
        key: "invest-transfer",
        name: "Investments",
        emoji: "📊",
        colour: "#495057",
        plaid: [
          "TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS",
          "TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS",
        ],
      },
      {
        key: "transfer-other",
        name: "Other transfers",
        emoji: "💸",
        colour: "#CED4DA",
        plaid: [
          "TRANSFER_IN_DEPOSIT",
          "TRANSFER_IN_CASH_ADVANCES_AND_LOANS",
          "TRANSFER_OUT_WITHDRAWAL",
        ],
      },
      {
        key: "card-payment",
        name: "Card payment",
        emoji: "💳",
        colour: "#212529",
        plaid: ["LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"],
      },
    ],
  },
];

const categoryByPlaid = new Map<string, string>();
const groupByPlaid = new Map<string, string>();
for (const group of STARTER_GROUPS) {
  for (const key of group.plaid) groupByPlaid.set(key, group.key);
  for (const category of group.categories)
    for (const key of category.plaid) categoryByPlaid.set(key, category.key);
}

/** Known Plaid detailed keys, for tests. */
export const STARTER_PLAID_KEYS = [...categoryByPlaid.keys()].sort();

function alreadySeeded(db: Db) {
  return Boolean(
    db.prepare("SELECT 1 FROM categories LIMIT 1").get() ||
    db.prepare("SELECT 1 FROM category_groups LIMIT 1").get(),
  );
}

/** Inserts the starter set when the database has never had a group or category. */
export function seedStarterCategories(db: Db) {
  if (alreadySeeded(db)) return false;
  write(db, () => {
    if (alreadySeeded(db)) return;
    const insertGroup = db.prepare(
      `INSERT INTO category_groups(id,name,emoji,colour,position)
       VALUES(?,?,?,?,?)`,
    );
    // Before groups had types there was no column; the upgrade fills it in.
    const setType = db
      .prepare(
        "SELECT 1 FROM pragma_table_info('category_groups') WHERE name='type'",
      )
      .get()
      ? db.prepare("UPDATE category_groups SET type=? WHERE id=?")
      : null;
    const insertCategory = db.prepare(
      `INSERT INTO categories(id,group_id,name,emoji,colour,position)
       VALUES(?,?,?,?,?,?)`,
    );
    const insertGroupKey = db.prepare(
      `INSERT INTO group_provider_keys(id,provider_key,group_id) VALUES(?,?,?)`,
    );
    const insertCategoryKey = db.prepare(
      `INSERT INTO category_provider_keys(id,provider_key,category_id) VALUES(?,?,?)`,
    );
    STARTER_GROUPS.forEach((group, groupIndex) => {
      const groupId = randomUUIDv7();
      insertGroup.run(
        groupId,
        group.name,
        group.emoji,
        group.colour,
        groupIndex,
      );
      if (group.type) setType?.run(group.type, groupId);
      for (const key of group.plaid)
        insertGroupKey.run(randomUUIDv7(), key, groupId);
      group.categories.forEach((category, categoryIndex) => {
        const categoryId = randomUUIDv7();
        insertCategory.run(
          categoryId,
          groupId,
          category.name,
          category.emoji,
          category.colour,
          categoryIndex,
        );
        for (const key of category.plaid)
          insertCategoryKey.run(randomUUIDv7(), key, categoryId);
      });
    });
  });
  return true;
}

/**
 * Loads every active Plaid provider key that maps to a live category.
 */
export function loadProviderCategories(db: Db): Map<string, string> {
  return new Map(
    db
      .prepare(
        `SELECT k.provider_key, k.category_id
         FROM category_provider_keys k
         JOIN categories c ON c.id=k.category_id
         WHERE k.deleted_at IS NULL AND c.deleted_at IS NULL`,
      )
      .raw()
      .all() as [string, string][],
  );
}

/**
 * Resolves a transaction's bank category keys (detailed first, then primary)
 * against a map loaded by `loadProviderCategories`.
 */
export function resolveProviderCategory(
  providerKeys: ReadonlyMap<string, string>,
  detailed: string | null | undefined,
  primary?: string | null | undefined,
): string | null {
  return (
    (detailed ? providerKeys.get(detailed) : undefined) ??
    (primary ? providerKeys.get(primary) : undefined) ??
    null
  );
}

/** The bank's category for a row, unless its payment says what it was for. */
export const bankCategory = (
  providerKeys: ReadonlyMap<string, string>,
  row: {
    plaidDetailed: string | null;
    plaidPrimary: string | null;
    paid: number;
    paidFor: string | null;
  },
): string | null =>
  row.paid
    ? row.paidFor
    : resolveProviderCategory(
        providerKeys,
        row.plaidDetailed,
        row.plaidPrimary,
      );

/**
 * Maps a Plaid detailed category onto a live category. Unknown keys, and a
 * missing detailed key, stay uncategorized.
 */
export function categoryForPlaid(
  db: Db,
  detailed: string | null | undefined,
): string | null {
  if (!detailed) return null;
  return (
    (db
      .prepare(
        `SELECT c.id FROM category_provider_keys k
         JOIN categories c ON c.id=k.category_id
         WHERE k.provider_key=? AND k.deleted_at IS NULL AND c.deleted_at IS NULL`,
      )
      .pluck()
      .get(detailed) as string | undefined) ?? null
  );
}
