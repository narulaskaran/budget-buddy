// A category belongs to one type. Every place that files a transaction offers
// only those that fit, and one that doesn't brings its type with it, asked first.
import { AxeBuilder } from "@axe-core/playwright";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import type { Db } from "../packages/db/src/database.ts";
import {
  expect,
  reviewUntil,
  settled,
  test,
  waitForTransitions,
} from "./support/app.ts";

interface Row {
  id: string;
  merchant: string;
  amountCents: number;
  categoryId: string | null;
  categorySource: string;
  type: string;
  userType: string | null;
  reviewed: boolean;
  needsReview: boolean;
  splits: { categoryId: string | null }[];
}
type Group = {
  id: string;
  name: string;
  type: string;
  categories: { id: string; name: string; type: string }[];
};

async function get<T>(api: APIRequestContext, url: string): Promise<T> {
  const response = await api.get(url);
  expect(response.ok(), url).toBe(true);
  return response.json() as Promise<T>;
}
const one = (api: APIRequestContext, base: string, id: string) =>
  get<Row>(api, `${base}/api/v1/transactions/${id}`);
const listed = async (api: APIRequestContext, base: string, query: string) =>
  (
    await get<{ items: Row[] }>(
      api,
      `${base}/api/v1/transactions?limit=100&${query}`,
    )
  ).items;
const groups = async (api: APIRequestContext, base: string) =>
  (
    await get<{ items: Group[] }>(
      api,
      `${base}/api/v1/category-groups?limit=100`,
    )
  ).items;
async function catalog(api: APIRequestContext, base: string) {
  const all = (await groups(api, base)).flatMap((g) => g.categories);
  return {
    id: (name: string) => all.find((c) => c.name === name)!.id,
    of: (type: string) => all.filter((c) => c.type === type).map((c) => c.name),
  };
}

const calm = async (page: Page) => {
  await waitForTransitions(page);
  await settled(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
    [],
  );
};
const drawer = (page: Page) => page.locator(".drawer-popup");
const choices = (page: Page) => page.locator("[data-choices]");
const type = (within: Locator, name: string) =>
  within
    .getByRole("group", { name: "Type", exact: true })
    .getByRole("button", { name, exact: true });
const names = (within: Locator) =>
  within
    .getByRole("option")
    .evaluateAll((all) =>
      all.map((el) => el.querySelector(".flex-1")!.textContent),
    );

/** Spending somebody filed, so that no bank category stands behind it. */
async function filed(api: APIRequestContext, url: string, name: string) {
  const { id } = await catalog(api, url);
  const row = (await listed(api, url, "types=regular")).find(
    (r) => r.amountCents < 0 && !r.splits.length,
  )!;
  const saved = await api.patch(`${url}/api/v1/transactions/${row.id}`, {
    data: { categoryId: id(name) },
    headers: { origin: url },
  });
  expect(saved.ok()).toBe(true);
  return row;
}

test("the drawer asks for the type first, and offers the categories that go with it", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const { id, of } = await catalog(request, url);
  const row = await filed(request, url, "Coffee");
  const server = () => one(request, url, row.id);
  await page.goto(`${url}/transactions/${row.id}`);
  const box = drawer(page);
  const field = box.locator("[data-category-field]");
  await expect(field).toHaveText("Coffee");

  // Merchant, type, category, tag, note: from top to bottom.
  const tops = await Promise.all(
    [
      box.getByLabel("Merchant"),
      type(box, "Spending"),
      field,
      box.getByLabel("Add a tag"),
      box.getByLabel("Note"),
    ].map(async (part) => (await part.boundingBox())!.y),
  );
  expect(tops).toEqual(tops.toSorted((a, b) => a - b));
  await expect(type(box, "Spending")).toHaveAttribute("aria-pressed", "true");
  await calm(page);

  await field.click();
  expect((await names(choices(page))).toSorted()).toEqual(
    [...of("regular"), "Show all categories"].toSorted(),
  );
  await calm(page);
  await page.keyboard.press("Escape");
  await expect(choices(page)).toBeHidden();
  await expect(box).toBeVisible();

  // A new type lets go of the category, says so, and the old type brings it back.
  await type(box, "Income").click();
  await expect(field).toHaveText("Choose a category");
  await expect(
    page.getByText("Coffee is a spending category, so it was cleared."),
  ).toBeVisible();
  await expect
    .poll(async () => {
      const { type, categoryId } = await server();
      return [type, categoryId];
    })
    .toEqual(["income", null]);
  await type(box, "Spending").click();
  await expect(field).toHaveText("Coffee");
  await expect
    .poll(async () => {
      const { type, categoryId } = await server();
      return [type, categoryId];
    })
    .toEqual(["regular", id("Coffee")]);

  // A transfer needs no category, and is never said to lack one.
  await type(box, "Transfer").click();
  await expect(box.getByText("Category (optional)")).toBeVisible();
  await expect(field).toHaveText("No category");
  await expect.poll(async () => (await server()).type).toBe("transfer");
  await expect(box).not.toContainText("Uncategorized");
  await field.click();
  expect((await names(choices(page))).toSorted()).toEqual(
    [...of("transfer"), "Show all categories"].toSorted(),
  );
  await page.keyboard.press("Escape");
  await expect(choices(page)).toBeHidden();

  // One undo puts back both.
  await page.keyboard.press("z");
  await expect(field).toHaveText("Coffee");
  await expect
    .poll(async () => {
      const { type, categoryId } = await server();
      return [type, categoryId];
    })
    .toEqual(["regular", id("Coffee")]);
});

test("a category of another type asks before it changes the type, by keyboard too", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const { id } = await catalog(request, url);
  const row = await filed(request, url, "Coffee");
  const now = async () => {
    const { type, categoryId } = await one(request, url, row.id);
    return [type, categoryId];
  };
  await page.goto(`${url}/transactions/${row.id}`);
  await expect(drawer(page).locator("[data-category-field]")).toBeVisible();
  await page.keyboard.press("c");
  await expect(drawer(page).locator("[data-category-field]")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(choices(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.type("interest");
  // Nothing that fits: the way to the rest is what Enter takes.
  expect(await names(choices(page))).toEqual(["Show all categories"]);
  await page.keyboard.press("Enter");
  expect(await names(choices(page))).toEqual(["Interest and dividends"]);
  await page.keyboard.press("Enter");
  const ask = page.getByRole("group", { name: "Change the type too?" });
  await expect(ask).toContainText(
    "Interest and dividends is an income category.",
  );
  await expect(ask).toContainText("from Spending to Income");
  await calm(page);
  await ask.getByRole("button", { name: "Keep Spending" }).click();
  await expect(choices(page).getByRole("combobox")).toBeFocused();
  expect(await now()).toEqual(["regular", id("Coffee")]);

  // What was typed is still there.
  await page.keyboard.press("Enter");
  await expect(
    ask.getByRole("button", { name: "Change to Income" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(now).toEqual(["income", id("Interest and dividends")]);
  await expect(type(drawer(page), "Income")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Left to Budget Buddy it is spending again, so the income category goes.
  await drawer(page)
    .getByRole("button", { name: "Work it out for me" })
    .click();
  await expect.poll(async () => (await now())[0]).toBe("regular");
  expect((await now())[1]).not.toBe(id("Interest and dividends"));
});

test("the parts of a split keep to the type of the whole", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const { of } = await catalog(request, url);
  const row = await filed(request, url, "Coffee");
  await page.goto(`${url}/transactions/${row.id}`);
  const box = drawer(page);
  await type(box, "Income").click();
  await expect
    .poll(async () => (await one(request, url, row.id)).type)
    .toBe("income");
  await box.getByRole("button", { name: "Split", exact: true }).click();
  await box.locator("[data-category-field]").first().click();
  expect((await names(choices(page))).toSorted()).toEqual(
    [...of("income"), "Uncategorized"].toSorted(),
  );
  await calm(page);
});

test("a row in the list is refiled across types, and a transfer can be filed", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const { id, of } = await catalog(request, url);
  const transfer = (await listed(request, url, "types=transfer")).find(
    (r) => !r.needsReview,
  )!;
  await page.goto(`${url}/transactions?types=transfer`);
  const file = page.locator(`[data-txn="${transfer.id}"] [data-file]`);
  await expect(file).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Uncategorized");
  await file.click();
  expect((await names(choices(page))).toSorted()).toEqual(
    [...of("transfer"), "Show all categories"].toSorted(),
  );
  await expect(choices(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.type("invest");
  await page.keyboard.press("Enter");
  await expect(file).toHaveText("Investments");
  await expect
    .poll(async () => {
      const { type, categoryId } = await one(request, url, transfer.id);
      return [type, categoryId];
    })
    .toEqual(["transfer", id("Investments")]);
});

test("a selection of several types is given one before it is filed", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const { id, of } = await catalog(request, url);
  const rows = await listed(request, url, "");
  const spent = rows.find((r) => r.type === "regular" && !r.splits.length)!;
  const moved = rows.find((r) => r.type === "transfer")!;
  // Tall enough to draw them all.
  await page.setViewportSize({ width: 1280, height: 6000 });
  await page.goto(url + "/transactions");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  const tick = (row: Row) =>
    page.locator(`[data-txn="${row.id}"]`).getByRole("checkbox").click();
  const bar = page.locator("[data-selection-bar]");
  const sheet = page.getByRole("dialog", { name: "Category" });

  await tick(spent);
  await bar.getByRole("button", { name: "Category" }).click();
  await expect(type(sheet, "Spending")).toHaveAttribute("aria-pressed", "true");
  expect((await names(sheet)).toSorted()).toEqual(of("regular").toSorted());
  await calm(page);
  await page.keyboard.press("Escape");

  await tick(moved);
  await bar.getByRole("button", { name: "Category" }).click();
  await expect(sheet).toContainText("may not all count as the same thing");
  await expect(sheet.getByRole("option")).toHaveCount(0);
  await type(sheet, "Income").click();
  await expect(sheet).toContainText("2 transactions will count as Income");
  await sheet.getByRole("option", { name: "Pay", exact: true }).click();
  for (const row of [spent, moved])
    await expect
      .poll(async () => {
        const { type, categoryId } = await one(request, url, row.id);
        return [type, categoryId];
      })
      .toEqual(["income", id("Pay")]);
  await page
    .locator(".toast", { hasText: "Income, under Pay" })
    .getByRole("button", { name: "Undo" })
    .click();
  for (const row of [spent, moved])
    await expect
      .poll(async () => {
        const { type, categoryId } = await one(request, url, row.id);
        return [type, categoryId];
      })
      .toEqual([row.type, row.categoryId]);
});

/** Filed by hand under spending and called income, from before the two had to agree. */
function outOfPlace(db: Db) {
  db.prepare(
    `UPDATE transactions SET user_type='income', type='income', category_source='user',
 category_id=(SELECT id FROM categories WHERE name='Coffee') WHERE id=(
 SELECT t.id FROM transactions t WHERE t.type='regular' AND t.amount_cents<0
 AND t.has_splits=0 AND t.deleted_at IS NULL AND t.pending=0 ORDER BY t.date DESC, t.id LIMIT 1)`,
  ).run();
}

test("a transaction left out of place says so, and can still be edited", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({ seed: outOfPlace });
  const { id, of } = await catalog(request, url);
  const row = (await listed(request, url, "types=income")).find(
    (r) => r.categoryId === id("Coffee"),
  )!;
  await page.goto(`${url}/transactions/${row.id}`);
  const box = drawer(page);
  const field = box.locator("[data-category-field]");
  await expect(field).toHaveText("Coffee");
  await expect(box).toContainText(
    "Coffee is a spending category. Pick another, or change the type.",
  );
  await calm(page);

  // Something else about it can change without settling that first.
  await box.getByLabel("Note").fill("Asked the bank");
  await box.getByLabel("Note").blur();
  await expect
    .poll(
      async () =>
        (
          await get<{ notes: string | null }>(
            request,
            `${url}/api/v1/transactions/${row.id}`,
          )
        ).notes,
    )
    .toBe("Asked the bank");
  expect((await one(request, url, row.id)).categoryId).toBe(id("Coffee"));

  await field.click();
  expect((await names(choices(page))).toSorted()).toEqual(
    [...of("income"), "Show all categories"].toSorted(),
  );
  await choices(page).getByRole("option", { name: "Pay", exact: true }).click();
  await expect(field).toHaveText("Pay");
  await expect(box).not.toContainText("Pick another");
  await expect
    .poll(async () => {
      const { type, categoryId } = await one(request, url, row.id);
      return [type, categoryId];
    })
    .toEqual(["income", id("Pay")]);
});

/** Something that counts as spending and looks like pay. */
function looksLikePay(db: Db) {
  const row = db
    .prepare(
      `SELECT t.id FROM transactions t WHERE t.type='regular' AND t.amount_cents<0
 AND t.has_splits=0 AND t.deleted_at IS NULL AND t.pending=0 ORDER BY t.date DESC LIMIT 1`,
    )
    .pluck()
    .get();
  // Nothing else is waiting, so that it is on the first page too.
  db.prepare("UPDATE transactions SET reviewed=1").run();
  db.prepare(
    "UPDATE transactions SET needs_review=1, reviewed=0, user_type=NULL WHERE id=?",
  ).run(row);
  db.prepare(
    `INSERT INTO guesses(transaction_id,type,type_confidence,category_id,category_confidence)
 SELECT ?, 'income', 0.91, id, 0.88 FROM categories WHERE name='Pay'`,
  ).run(row);
}

test("a type and category guessed together are accepted together", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({ seed: looksLikePay });
  const { id } = await catalog(request, url);
  const { items } = await get<{
    items: { id: string; merchant: string; guess: { type: string } | null }[];
  }>(request, `${url}/api/v1/review?limit=100`);
  const row = items.find((r) => r.guess?.type === "income")!;
  const now = async () => {
    const { type, categoryId, reviewed } = await one(request, url, row.id);
    return [type, categoryId, reviewed];
  };
  const before = await now();
  await page.goto(url + "/transactions?review=1");
  const bar = page.locator("[data-review-bar]");
  await reviewUntil(page, bar.locator("[data-slot=guess]"));
  await expect(bar.locator("[data-slot=guess]")).toHaveText(
    "Looks like income, under Pay · 91% sure",
  );
  await expect(bar.getByRole("button", { name: "Keep as is" })).toBeVisible();
  await calm(page);
  // Looking changes nothing; accepting changes both at once.
  expect(await now()).toEqual(before);
  await bar.getByRole("button", { name: "Accept" }).click();
  await expect.poll(now).toEqual(["income", id("Pay"), true]);
  await page.keyboard.press("z");
  await expect.poll(now).toEqual(before);

  await page.goto(url + "/");
  const item = page.locator(`[data-review="${row.id}"]`);
  await expect(item).toContainText("Pay, as Income?");
  await item.getByRole("button", { name: /^File .* under Pay/ }).click();
  await expect.poll(now).toEqual(["income", id("Pay"), true]);
});

test("a rule’s category follows what it counts as", async ({ demo, page }) => {
  const url = await demo();
  await page.goto(url + "/rules");
  await page.getByRole("button", { name: "New rule" }).click();
  const box = page.getByRole("dialog", { name: "New rule" });
  await box.getByLabel("Text to look for").fill("NOODLE");
  const field = box.locator("[data-category-field]");
  await field.click();
  await expect(choices(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.type("coffee");
  await page.keyboard.press("Enter");
  await expect(box).toContainText(
    "Only for those that already count as spending",
  );
  await box.getByRole("button", { name: "Also do this" }).click();
  // It starts as what the category is, and stands before it.
  await expect(box.getByRole("combobox", { name: "Type" })).toHaveText(
    "Spending",
  );
  await box.getByRole("combobox", { name: "Type" }).click();
  await page.getByRole("option", { name: "Income", exact: true }).click();
  await expect(field).toHaveText("Choose one");
  await field.click();
  await expect(choices(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.type("coffee");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Change to Spending" }).click();
  await expect(field).toHaveText("Coffee");
  await expect(box.getByRole("combobox", { name: "Type" })).toHaveText(
    "Spending",
  );
  await expect(
    box.getByRole("button", { name: "Save and update" }),
  ).toBeVisible();
  await expect(box.getByRole("alert")).toHaveCount(0);
  await calm(page);
});

test("a group is given its type, and says when it can’t change", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.goto(url + "/budgets");
  await page.getByRole("button", { name: "Organize" }).click();
  const box = page.getByRole("dialog", { name: "Organize budgets" });
  const action = async (name: string) => {
    await box.getByRole("combobox", { name: "Action" }).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await action("Add group");
  await expect(type(box, "Spending")).toHaveAttribute("aria-pressed", "true");
  await box.getByLabel("New name").fill("Side work");
  await type(box, "Income").click();
  await calm(page);
  await box.getByRole("button", { name: "Add group" }).click();
  const made = async () =>
    (await groups(request, url)).find((g) => g.name === "Side work")?.type;
  await expect.poll(made).toBe("income");

  await page.getByRole("button", { name: "Organize" }).click();
  await box.getByRole("combobox", { name: "Group or category" }).click();
  await page.getByRole("option", { name: "Food", exact: true }).click();
  await action("Change type");
  await expect(box.getByRole("button", { name: "Change type" })).toBeDisabled();
  await type(box, "Income").click();
  await box.getByRole("button", { name: "Change type" }).click();
  await expect(page.getByText("Couldn’t save that change")).toBeVisible();
  expect(
    (await groups(request, url)).find((g) => g.name === "Food")!.type,
  ).toBe("regular");
});

test("a bill offers what its money is likely for, and the rest unasked", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const { id, of } = await catalog(request, url);
  await page.goto(url + "/recurring");
  await page.getByRole("button", { name: "Add bill" }).click();
  const box = page.getByRole("dialog", { name: "Add bill" });
  const field = box.locator("[data-category-field]");
  const way = (name: string) =>
    box
      .getByRole("group", { name: "Which way" })
      .getByRole("button", { name, exact: true });
  const offered = async () => (await names(choices(page))).toSorted();
  const pick = (name: string) =>
    choices(page).getByRole("option", { name, exact: true }).click();

  // Money going out: spending, and the rest one step away.
  await field.click();
  expect(await offered()).toEqual(
    ["Uncategorized", ...of("regular"), "Show all categories"].toSorted(),
  );
  await calm(page);
  await pick("Show all categories");
  expect(await offered()).toEqual(
    [
      "Uncategorized",
      ...of("regular"),
      ...of("income"),
      ...of("transfer"),
    ].toSorted(),
  );
  await pick("Card payment");
  await expect(field).toHaveText("Card payment");

  // Money coming in is income, or somebody paying back their part.
  await way("Income").click();
  await field.click();
  expect(await offered()).toEqual(
    ["Uncategorized", ...of("income"), ...of("regular")].toSorted(),
  );
  expect((await names(choices(page)))[1]).toBe("Pay");
  await pick("Pay");
  await expect(field).toHaveText("Pay");
  // Pay is no reason for a bill.
  await way("A bill").click();
  await expect(field).toHaveText("Uncategorized");
  await way("Income").click();
  await field.click();
  await pick("Rent");

  await box.getByLabel("Name").fill("Roommate");
  await box.getByLabel("Amount", { exact: true }).fill("800");
  await box.getByRole("button", { name: "Add bill" }).click();
  await expect(page).toHaveURL(/\/recurring\/[\w-]+$/);
  const bill = () =>
    get<{ amountCents: number; categoryId: string | null }>(
      request,
      `${url}/api/v1/recurrings/${page.url().split("/").at(-1)}`,
    );
  expect(await bill()).toMatchObject({
    amountCents: 80_000,
    categoryId: id("Rent"),
  });
  // What is set is kept, and can be taken off.
  const made = page.getByRole("dialog");
  await made.getByRole("button", { name: "Edit" }).click();
  await expect(made.locator("[data-category-field]")).toHaveText("Rent");
  await made.locator("[data-category-field]").click();
  await pick("Uncategorized");
  await made.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await bill()).categoryId).toBe(null);

  await page.goto(url + "/recurring");
  await page.getByRole("button", { name: "Schedule a charge" }).click();
  await page.locator("[data-category-field]").click();
  expect(await offered()).toEqual(
    ["Uncategorized", ...of("regular"), "Show all categories"].toSorted(),
  );
});
