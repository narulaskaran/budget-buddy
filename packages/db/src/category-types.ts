// Every category belongs to one type, its group's: spending, income or transfer.
// A transaction is only ever filed by choice under a category of its own type.
import type { TransactionType } from "@budget-buddy/domain";
import type { Db } from "./database.ts";

export type CategoryTypes = ReadonlyMap<string, TransactionType>;

export const isType = (value: unknown): value is TransactionType =>
  value === "regular" || value === "income" || value === "transfer";

export const categoryTypes = (db: Db): CategoryTypes =>
  new Map(
    db
      .prepare(
        "SELECT c.id, g.type FROM categories c JOIN category_groups g ON g.id=c.group_id",
      )
      .raw()
      .all() as [string, TransactionType][],
  );

/** A row without a category, or not yet typed, has nothing to disagree. */
export const fits = (
  types: CategoryTypes,
  categoryId: string | null,
  type: string | null,
): boolean =>
  categoryId === null || type === null || types.get(categoryId) === type;

const KIND = {
  regular: "spending",
  income: "income",
  transfer: "transfers",
} as const;

/** Why `categoryId` can't go on a transaction of this type. */
export const misfit = (types: CategoryTypes, categoryId: string) =>
  `That category is for ${KIND[types.get(categoryId) ?? "regular"]}. Change the type as well, or choose another category.`;
