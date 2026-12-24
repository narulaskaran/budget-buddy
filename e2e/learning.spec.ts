// Learning as a person meets it: turned on in Settings, its guesses in To
// Review, and one key to say each is right.
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { Db } from "../packages/db/src/database.ts";
import { retype } from "../packages/db/src/typing.ts";
import { expect, settled, test } from "./support/app.ts";
import { bankServer } from "./support/bank.ts";

const calm = async (page: Page) => {
  await settled(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
    [],
  );
};

/** Trattoria is Date night, however the bank files it, and Example Pay is not a transfer. */
function household(db: Db) {
  const id = (sql: string, ...values: unknown[]) =>
    db
      .prepare(`${sql} RETURNING id`)
      .pluck()
      .get(...values) as string;
  id(
    "INSERT INTO connections(environment,name) VALUES('production','Example Bank')",
  );
  const account = id(
    "INSERT INTO accounts(kind,name) VALUES('checking','Checking')",
  );
  const dates = id(
    "INSERT INTO categories(name,emoji,group_id) SELECT 'Date night','🌹',id FROM category_groups WHERE type='regular' ORDER BY id LIMIT 1",
  );
  const add = (
    merchant: string,
    day: number,
    more: Record<string, unknown> = {},
  ) => {
    const row = {
      account_id: account,
      date: `2026-02-${String(day).padStart(2, "0")}`,
      amount_cents: -4200,
      merchant,
      bank_merchant: merchant,
      ...more,
    };
    const names = Object.keys(row);
    return id(
      `INSERT INTO transactions(${names}) VALUES(${names.map(() => "?")})`,
      ...Object.values(row),
    );
  };
  const out = { plaid_primary: "TRANSFER_OUT" };
  const own = {
    category_id: dates,
    category_source: "user",
    reviewed: 1,
    reviewed_source: "user",
  };
  for (let day = 1; day <= 5; day += 1) {
    add("Trattoria", day, own);
    add("Example Pay", day, { ...out, ...own, user_type: "regular" });
  }
  const dinner = add("Trattoria", 9),
    payment = add("Example Pay", 10, out);
  retype(db);
  return { dates, dinner, payment };
}

test("learning is turned on, and each guess is confirmed with one key", async ({
  page,
}) => {
  const bank = await bankServer();
  try {
    const { dates, dinner, payment } = household(bank.db);
    const row = (id: string) =>
      bank.db
        .prepare(
          "SELECT category_id category, category_source source, type, reviewed FROM transactions WHERE id=?",
        )
        .get(id);
    await page.goto(bank.url + "/settings");
    const card = page.locator("[data-slot=learning]");
    await card.getByRole("button", { name: "Turn on learning" }).click();
    await expect(card).toContainText(
      "from 10 category choices of yours. 2 transactions to confirm.",
    );
    await calm(page);

    await page.goto(bank.url + "/");
    const list = page.getByRole("list", { name: "Transactions to review" });
    await expect(list).toContainText("Probably spending, under Date night");
    await expect(list).toContainText("Date night?");
    await calm(page);

    await page.goto(bank.url + "/transactions?review=1");
    const bar = page.locator("[data-review-bar]");
    await expect(bar).toContainText("Example Pay");
    await expect(bar.locator("[data-slot=guess]")).toContainText(
      "Probably spending, under Date night",
    );
    await calm(page);
    await bar.focus();
    await page.keyboard.press("Enter");
    await expect(bar).toContainText("Trattoria");
    await expect(bar).toContainText(/Date night, \d+% sure/);
    await page.keyboard.press("Enter");
    const filed = {
      category: dates,
      source: "user",
      type: "regular",
      reviewed: 1,
    };
    await expect.poll(() => row(payment)).toEqual(filed);
    await expect.poll(() => row(dinner)).toEqual(filed);
  } finally {
    await bank.close();
  }
});
