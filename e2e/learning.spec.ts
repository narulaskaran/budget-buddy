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
    payment = add("Example Pay", 10, {
      ...out,
      description: "ACH DEBIT 0042",
    });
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

for (const from of ["row", "drawer", "selection", "keyboard"] as const)
  test(`confirming from the ${from} saves the category on screen`, async ({
    page,
  }) => {
    const bank = await bankServer();
    try {
      const { dates, dinner, payment } = household(bank.db);
      const other = bank.db
        .prepare("SELECT id FROM categories WHERE name='Groceries'")
        .pluck()
        .get() as string;
      const guess = (category: string) => {
        bank.db
          .prepare(
            "UPDATE transactions SET category_id=?, category_source='provider' WHERE id=?",
          )
          .run(category, dinner);
        bank.db
          .prepare(
            `INSERT INTO guesses(transaction_id,type,type_confidence,category_id,category_confidence)
 VALUES(?,'regular',0.9,?,0.9) ON CONFLICT(transaction_id) DO UPDATE SET category_id=excluded.category_id`,
          )
          .run(dinner, category);
        retype(bank.db);
      };
      // Only the dinner waits, but for a selection of more than one.
      if (from !== "selection")
        bank.db
          .prepare("UPDATE transactions SET reviewed=1 WHERE id=?")
          .run(payment);
      guess(other);
      const row = page.locator(`[data-txn="${dinner}"]`);
      const box = page.locator(".drawer-popup");
      await page.goto(
        bank.url +
          (from === "drawer"
            ? `/transactions/${dinner}`
            : "/transactions?review=1"),
      );
      await expect(from === "drawer" ? box : row).toContainText("Groceries");
      await settled(page);
      // Learning files it elsewhere, and the page has not heard.
      guess(dates);
      if (from === "row")
        await row.getByRole("button", { name: "Mark reviewed" }).click();
      else if (from === "drawer")
        await box.getByRole("checkbox", { name: "Reviewed" }).click();
      else if (from === "keyboard") {
        await page.locator("[data-review-bar]").focus();
        await page.keyboard.press("r");
      } else {
        await page.getByRole("button", { name: "Select", exact: true }).click();
        for (const id of [dinner, payment])
          await page
            .locator(`[data-txn="${id}"]`)
            .getByRole("checkbox")
            .click();
        await page
          .locator("[data-selection-bar]")
          .getByRole("button", { name: "Mark reviewed" })
          .click();
        await page.getByRole("button", { name: "Apply to 2" }).click();
      }
      await expect
        .poll(() =>
          bank.db
            .prepare(
              "SELECT category_id category, category_source source, reviewed FROM transactions WHERE id=?",
            )
            .get(dinner),
        )
        .toEqual({ category: other, source: "user", reviewed: 1 });
    } finally {
      await bank.close();
    }
  });

const waitingAt = (page: Page, id: string) =>
  page
    .locator(`main [data-txn="${id}"]`)
    .getByRole("button", { name: /^Mark reviewed/ });

test("a second click can't land on the row that slides up", async ({
  page,
}) => {
  const bank = await bankServer();
  try {
    const { payment } = household(bank.db);
    // Alike, so that nothing but the list itself moves when one goes.
    const below = bank.db
      .prepare(
        `INSERT INTO transactions(account_id,date,amount_cents,merchant,bank_merchant,description,plaid_primary)
 SELECT account_id,'2026-02-08',amount_cents,merchant,bank_merchant,description,plaid_primary
 FROM transactions WHERE id=? RETURNING id`,
      )
      .pluck()
      .get(payment) as string;
    retype(bank.db);
    const reviewed = (id: string) =>
      bank.db
        .prepare("SELECT reviewed FROM transactions WHERE id=?")
        .pluck()
        .get(id);
    await page.goto(bank.url + "/transactions?review=1");
    await expect(waitingAt(page, below)).toBeVisible();
    await settled(page);
    const at = (await waitingAt(page, payment).boundingBox())!;
    const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
    await page.mouse.click(x, y);
    await page.waitForTimeout(40);
    await page.mouse.click(x, y);
    await expect(page.locator(`main [data-txn="${payment}"]`)).toHaveCount(0);
    await expect(waitingAt(page, below)).toBeVisible();
    await expect.poll(() => reviewed(payment)).toBe(1);
    expect(reviewed(below)).toBe(0);
    // Once the list has moved, the next one answers as usual.
    await waitingAt(page, below).click();
    await expect.poll(() => reviewed(below)).toBe(1);
  } finally {
    await bank.close();
  }
});

for (const from of ["queue", "drawer"] as const)
  test(`the ${from} can do the same next time`, async ({ page }) => {
    const bank = await bankServer();
    try {
      const { payment } = household(bank.db);
      const rules = () =>
        bank.db
          .prepare("SELECT actions FROM rules WHERE deleted_at IS NULL")
          .pluck()
          .all();
      await page.goto(
        bank.url +
          (from === "queue"
            ? "/transactions?review=1"
            : `/transactions/${payment}`),
      );
      const place = page.locator(
        from === "queue" ? "[data-review-bar]" : ".drawer-popup",
      );
      await expect(place).toContainText("Bank’s text: ACH DEBIT 0042");
      const box = place.getByRole("checkbox", {
        name: /^Do the same next time/,
      });
      await expect(box).not.toBeChecked();
      await expect(place).toContainText(
        "Money out to “Example Pay” on Checking",
      );
      await box.click();
      await calm(page);
      await place.getByRole("button", { name: "Own account" }).click();
      await expect.poll(rules).toEqual([JSON.stringify({ type: "transfer" })]);
      // One step back takes both away.
      await page
        .getByRole("button", { name: "Undo", exact: true })
        .last()
        .click();
      await expect.poll(rules).toEqual([]);
    } finally {
      await bank.close();
    }
  });
