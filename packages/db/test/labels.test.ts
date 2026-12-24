import { expect, test } from "vitest";
import { loadLabels, seedCategories } from "../src/labels.ts";
import { withDb } from "./helpers.ts";

test("learns only from what a person chose or confirmed", () => {
  withDb((db) => {
    const id = (sql: string, ...values: unknown[]) =>
      db
        .prepare(`${sql} RETURNING id`)
        .pluck()
        .get(...values) as string;
    const account = id("INSERT INTO accounts(kind) VALUES('credit')");
    const group = id("INSERT INTO category_groups(name) VALUES('G')");
    const category = (name: string) =>
      id("INSERT INTO categories(name,group_id) VALUES(?,?)", name, group);
    const food = category("Food"),
      fun = category("Fun"),
      gone = category("Gone");
    db.prepare("UPDATE categories SET deleted_at='2026-01-01' WHERE id=?").run(
      gone,
    );
    db.prepare(
      "DELETE FROM category_provider_keys WHERE provider_key='FOOD'",
    ).run();
    db.prepare(
      "INSERT INTO category_provider_keys(provider_key,category_id) VALUES('FOOD',?)",
    ).run(food);
    const add = (merchant: string, values: Record<string, unknown>) => {
      const row = {
        account_id: account,
        date: "2026-03-01",
        amount_cents: -500,
        merchant,
        category_id: food,
        plaid_primary: "FOOD",
        type: "regular",
        ...values,
      };
      const names = Object.keys(row);
      return id(
        `INSERT INTO transactions(${names}) VALUES(${names.map(() => "?")})`,
        ...Object.values(row),
      );
    };
    const seen = { reviewed: 1, reviewed_source: "user" };
    add("confirmed", { category_source: "provider", ...seen });
    add("renamed", {
      category_source: "user",
      category_id: fun,
      bank_merchant: "at the bank",
      date: "2026-02-01",
    });
    add("nobody looked", { category_source: "provider" });
    add("a rule looked", {
      category_source: "provider",
      reviewed: 1,
      reviewed_source: "rule",
    });
    add("filed by a rule", { category_source: "rule", ...seen });
    add("transfer", { category_source: "user", type: "transfer" });
    add("pending", { category_source: "user", pending: 1 });
    add("voided", { category_source: "user", voided: 1 });
    add("split", { category_source: "user", has_splits: 1 });
    add("refund", { category_source: "user", inherits_category: 1 });
    add("deleted", { category_source: "user", deleted_at: "2026-03-02" });
    add("old category", {
      category_source: "provider",
      category_id: gone,
      ...seen,
    });

    add("open", { category_source: "provider", plaid_primary: "TRANSFER_OUT" });
    add("a pair", {
      category_source: "provider",
      type_reason: "transfer-pair",
    });
    add("typed by a rule", {
      category_source: "provider",
      rule_type: "transfer",
    });

    const labels = loadLabels(db);
    expect(
      labels.categories.map((l) => [l.merchant, l.answer, l.hint]),
    ).toEqual([
      ["at the bank", fun, food],
      ["confirmed", food, food],
    ]);
    expect(labels.types.map((l) => [l.merchant, l.answer])).toEqual([
      ["at the bank", "regular"],
      ["confirmed", "regular"],
      ["transfer", "transfer"],
      ["old category", "regular"],
    ]);
    expect(labels.open.map((o) => [o.merchant, o.typeHint]).sort()).toEqual([
      ["a rule looked", "regular"],
      ["nobody looked", "regular"],
      ["open", "transfer"],
    ]);
  });
});

test("a seed is never offered a category that only holds transfers", () => {
  withDb((db) => {
    const group = db
      .prepare("INSERT INTO category_groups(name) VALUES('G') RETURNING id")
      .pluck()
      .get();
    for (const [name, ...keys] of [
      ["Moves", "TRANSFER_OUT_TEST"],
      ["Mixed", "TRANSFER_IN_TEST", "FOOD_TEST"],
      ["Custom"],
    ]) {
      const id = db
        .prepare(
          "INSERT INTO categories(name,group_id) VALUES(?,?) RETURNING id",
        )
        .pluck()
        .get(name, group);
      for (const key of keys)
        db.prepare(
          "INSERT INTO category_provider_keys(provider_key,category_id) VALUES(?,?)",
        ).run(key, id);
    }
    const names = seedCategories(db)
      .filter((c) => c.groupName === "G")
      .map((c) => c.name);
    expect(names.sort()).toEqual(["Custom", "Mixed"]);
  });
});
