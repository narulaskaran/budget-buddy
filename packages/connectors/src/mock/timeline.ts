// What is still moving today, and what later syncs will say about it.
import { addDays } from "../calendar.ts";
import type { Entry, NewEntry } from "./ledger.ts";

export interface Change {
  added: Entry[];
  modified: Entry[];
  removed: Entry[];
}

export type PendingCase = "linked" | "unlinked" | "ambiguous";

const restaurant = {
  account: "everyday",
  merchant: "Neighborhood Bistro",
  category: "FOOD_AND_DRINK/RESTAURANT",
} as const;

export function timeline(
  today: string,
  pendingCase: PendingCase,
): { current: Entry[]; steps: Change[] } {
  const row = (
    id: string,
    fields: NewEntry,
    pending = false,
    date = today,
  ): Entry => ({ ...fields, id: `tx-${today}-${id}`, date, pending });
  const coffee = {
    account: "everyday",
    merchant: "Corner Coffee",
    category: "FOOD_AND_DRINK/COFFEE",
  } as const;
  const bakery = {
    account: "everyday",
    merchant: "Station Bakery",
    category: "FOOD_AND_DRINK/OTHER_FOOD_AND_DRINK",
    cents: -8_75,
  } as const;

  // A meal before the tip, a fuel pump's hold, a coffee still pending, an order
  // whose final price is not settled, and a charge the bank posted twice.
  const meal = row("meal-pending", { ...restaurant, cents: -42_00 }, true);
  const hold = row(
    "fuel-hold",
    {
      account: "travel",
      merchant: "Fuel Station",
      category: "TRANSPORTATION/GAS",
      cents: -100_00,
    },
    true,
    addDays(today, -1),
  );
  const cup = row("coffee-pending", { ...coffee, cents: -6_40 }, true);
  const order = row(
    "online-order",
    {
      account: "everyday",
      merchant: "Online Marketplace",
      category: "GENERAL_MERCHANDISE/ONLINE_MARKETPLACES",
      cents: -119_99,
    },
    false,
    addDays(today, -1),
  );
  const first = row("bakery", bakery);
  const twice = row("bakery-again", bakery);

  // The meal posts with its tip, under a new ID.
  const posted: Entry = {
    ...row("meal-posted", { ...restaurant, cents: -50_00 }),
    ...(pendingCase === "linked" ? { replaces: meal.id } : {}),
  };
  const added = [
    posted,
    row("bus-fare", {
      account: "checking",
      merchant: "City Transit Fare",
      category: "TRANSPORTATION/PUBLIC_TRANSIT",
      cents: -2_90,
    }),
  ];
  // Two rows that could each be the unlinked meal.
  if (pendingCase === "ambiguous")
    added.push(row("meal-other", { ...restaurant, cents: -45_00 }));

  return {
    current: [meal, hold, cup, order, first, twice],
    steps: [
      {
        removed: [meal, hold],
        modified: [{ ...order, cents: -129_99 }],
        added,
      },
      {
        removed: [cup, twice],
        modified: [{ ...posted, merchant: "Neighborhood Bistro Downtown" }],
        added: [
          {
            ...row("coffee-posted", { ...coffee, cents: -6_40 }),
            replaces: cup.id,
          },
          row("dinner-pending", { ...restaurant, cents: -31_00 }, true),
        ],
      },
    ],
  };
}
