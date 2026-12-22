// Agents may say "Groceries" where the ledger wants an id.
import type { Db } from "@budget-buddy/db/database";
import { ToolError } from "./reply.ts";

type Named = { id: string; name: string };
export type Kind = "category" | "group" | "account" | "tag";

const SQL: Record<Kind, string> = {
  category: "SELECT id, name FROM categories WHERE deleted_at IS NULL",
  group: "SELECT id, name FROM category_groups WHERE deleted_at IS NULL",
  account:
    "SELECT id, coalesce(user_name,name,'Account') name FROM accounts WHERE deleted_at IS NULL",
  tag: "SELECT id, name FROM tags WHERE deleted_at IS NULL",
};
const LISTED_BY: Record<Kind, string> = {
  category: "list_categories",
  group: "list_categories",
  account: "accounts",
  tag: "list_tags",
};
/** How a transaction without a category is asked for. */
const NO_CATEGORY = new Set(["uncategorised", "uncategorized", "none"]);

const plain = (text: string) =>
  text.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");

export class Names {
  private lists = new Map<Kind, Named[]>();
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  all(kind: Kind) {
    let list = this.lists.get(kind);
    if (!list) {
      list = this.db.prepare(SQL[kind]).all() as Named[];
      this.lists.set(kind, list);
    }
    return list;
  }

  /** The name to show for an id. */
  of(kind: Kind, id: string | null) {
    return id === null
      ? null
      : (this.all(kind).find((item) => item.id === id)?.name ?? null);
  }

  /** The id if there is one of that name, and undefined if there is none. */
  find(kind: Kind, value: string) {
    const wanted = plain(value);
    return this.all(kind).some(
      (item) => item.id === value || plain(item.name) === wanted,
    )
      ? this.id(kind, value)
      : undefined;
  }

  id(kind: Kind, value: string): string {
    const list = this.all(kind);
    if (list.some((item) => item.id === value)) return value;
    const wanted = plain(value);
    const found = list.filter((item) => plain(item.name) === wanted);
    if (found.length === 1) return found[0]!.id;
    if (found.length > 1)
      throw new ToolError(
        `More than one ${kind} is called "${value}". Use an id: ${found.map((f) => f.id).join(", ")}.`,
      );
    const near = list
      .filter((item) => {
        const name = plain(item.name);
        return name.includes(wanted) || wanted.includes(name);
      })
      .slice(0, 5)
      .map((item) => `"${item.name}"`);
    throw new ToolError(
      `No ${kind} is called "${value.slice(0, 80)}".${near.length ? ` Close: ${near.join(", ")}.` : ""} ${LISTED_BY[kind]} has them all.`,
    );
  }

  ids(kind: Kind, values: string[] | undefined) {
    return values?.map((value) => this.id(kind, value));
  }

  /** Null stands for no category. */
  categories(values: string[] | undefined) {
    return values?.map((value) =>
      NO_CATEGORY.has(plain(value)) &&
      !this.all("category").some((item) => plain(item.name) === plain(value))
        ? null
        : this.id("category", value),
    );
  }
}
