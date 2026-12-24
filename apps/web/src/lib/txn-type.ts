// What a transaction counts as, and the categories that go with each. A
// category's type is its group's: never told from its name.
import type { Category, Txn, TxnType } from "../types.ts";

export const TYPES: readonly TxnType[] = ["regular", "income", "transfer"];

export const typeNames: Record<TxnType, string> = {
  regular: "Spending",
  income: "Income",
  transfer: "Transfer",
};

export const typeOptions = TYPES.map((value) => ({
  value,
  label: typeNames[value],
}));

/** "Pay is an income category". */
const kindOf: Record<TxnType, string> = {
  regular: "a spending category",
  income: "an income category",
  transfer: "a transfer category",
};
export const categoryKind = (category: Pick<Category, "name" | "type">) =>
  `${category.name} is ${kindOf[category.type]}`;

/** A refund counts as spending: it takes some of it back. */
export const typeOf = (txn: Pick<Txn, "income" | "transfer">): TxnType =>
  txn.transfer ? "transfer" : txn.income ? "income" : "regular";

/** The server's word for it. A row it has not typed counts as spending. */
export const readType = (type: string | null | undefined): TxnType =>
  type === "income" || type === "transfer" ? type : "regular";

/** What to call having no category. A transfer needs none, so lacks nothing. */
export const noCategory = (type: TxnType) =>
  type === "transfer" ? "No category" : "Uncategorized";

export const ofType = <C extends Pick<Category, "type">>(
  categories: readonly C[],
  type: TxnType,
) => categories.filter((c) => c.type === type);
