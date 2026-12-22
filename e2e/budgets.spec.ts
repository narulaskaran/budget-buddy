// The Budgets screen on the demo household, held against the API's figures.
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./support/app.ts";

const MONTH = "2026-03";

async function figures(request: APIRequestContext, url: string, month = MONTH) {
  const get = async (path: string) =>
    (await request.get(url + "/api/v1" + path)).json();
  const budgets = await get(`/budgets?month=${month}`);
  const summary = await get(`/months/${month}`);
  const groups = (await get("/category-groups?limit=100")).items as {
    id: string;
    name: string;
    categories: { id: string; name: string }[];
  }[];
  const categories = groups.flatMap((g) => g.categories);
  const id = (name: string) => categories.find((c) => c.name === name)!.id;
  const item = (name: string) =>
    budgets.items.find(
      (i: { categoryId: string }) => i.categoryId === id(name),
    )!;
  return { budgets, summary, groups, id, item };
}

/** The amounts shown in a part of the page, in cents, in reading order. */
const amounts = (part: Locator) =>
  part
    .locator("[data-money]")
    .allTextContents()
    .then((all) =>
      all.map((text) => {
        const shown = text.match(/\$[\d,]+(\.\d\d)?/)![0];
        const [dollars = "", cents = "00"] = shown.slice(1).split(".");
        return Number(dollars.replaceAll(",", "") + cents);
      }),
    );

const line = (page: Page, id: string) => page.locator(`[data-line="${id}"]`);

const drawer = (page: Page) => page.getByRole("dialog");

async function edit(
  page: Page,
  id: string,
  amount: string,
  scope: "This month only" | "From now on",
) {
  await line(page, id).click();
  await drawer(page).getByLabel("Monthly budget").fill(amount);
  await drawer(page).getByRole("button", { name: scope }).click();
}

const undo = (page: Page, title: string) =>
  page
    .locator(".toast", { hasText: title })
    .getByRole("button", { name: "Undo" })
    .click();

test.use({ viewport: { width: 1440, height: 900 } });

test("every figure on the screen is the API's", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const api = await figures(request, url);
  await page.goto(url + "/budgets");
  await expect(page.locator("[data-budget]").first()).toBeVisible();

  const { summary } = api;
  const hero = page.locator('dl[aria-label="How it adds up"]');
  expect(await amounts(hero.locator(".."))).toEqual([
    Math.abs(summary.freeToSpendCents),
    summary.budgetCents,
    summary.billsCents,
    summary.nonRecurringSpendCents,
  ]);
  // The month's total is the sum's "spent" until there are bills beside it.
  expect(summary.billsCents).toBe(0);
  expect(summary.netSpendCents).toBe(summary.nonRecurringSpendCents);
  await expect(page.locator("[data-total]")).toHaveCount(0);

  const budgeted = api.budgets.items.filter(
    (i: { budgeted: boolean }) => i.budgeted,
  );
  expect(await page.locator("[data-line]").count()).toBe(budgeted.length);
  for (const item of budgeted) {
    const shown = line(page, item.categoryId);
    expect(await amounts(shown)).toEqual([
      item.netSpendCents,
      item.effectiveCents,
    ]);
    const left = await shown.getByRole("meter").getAttribute("aria-valuetext");
    const words = `$${(Math.abs(item.leftCents) / 100).toLocaleString("en-US", { minimumFractionDigits: item.leftCents % 100 ? 2 : 0 })}`;
    expect(left).toContain(
      item.leftCents < 0
        ? `Over by ${words}`
        : item.leftCents
          ? `${words} left`
          : "All used",
    );
  }
  for (const group of api.budgets.groups) {
    const shown = page.locator(`[data-group="${group.groupId}"]`);
    if (await shown.count())
      expect(await amounts(shown)).toEqual([
        group.budgetedSpentCents,
        group.limitCents,
      ]);
  }
  for (const item of api.budgets.items.filter(
    (i: { budgeted: boolean; netSpendCents: number }) =>
      !i.budgeted && i.netSpendCents,
  ))
    expect(
      await amounts(page.locator(`[data-unbudgeted="${item.categoryId}"]`)),
    ).toEqual([item.netSpendCents]);

  // Another month, from the address, with that month's figures.
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page).toHaveURL(/month=2026-02/);
  await expect(page.getByText("Left over in February")).toBeVisible();
  const past = await figures(request, url, "2026-02");
  await expect
    .poll(() =>
      amounts(page.locator('dl[aria-label="How it adds up"]').locator("..")),
    )
    .toContain(past.summary.nonRecurringSpendCents);
});

test("a budget changes for this month only or from now on, with Undo", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const before = await figures(request, url);
  const id = before.id("Groceries");
  const next = async () =>
    (await figures(request, url, "2026-04")).item("Groceries").budgetCents;
  const april = await next();
  await page.goto(url + "/budgets");

  await edit(page, id, "500", "This month only");
  await expect(drawer(page).locator("[data-scope-hint]")).toContainText(
    "Only March changes",
  );
  await drawer(page).getByRole("button", { name: "Save budget" }).click();
  await expect.poll(() => amounts(line(page, id))).toContain(50000);
  await expect
    .poll(async () => (await figures(request, url)).item("Groceries").source)
    .toBe("this-month");
  expect(await next()).toBe(april);
  await undo(page, "Groceries saved");
  await expect
    .poll(() => amounts(line(page, id)))
    .toContain(before.item("Groceries").effectiveCents);

  await edit(page, id, "450.50", "From now on");
  await expect(drawer(page).locator("[data-scope-hint]")).toContainText(
    "every month after",
  );
  await drawer(page).getByRole("button", { name: "Save budget" }).click();
  await expect.poll(next).toBe(45050);
  await expect.poll(() => amounts(line(page, id))).toContain(45050);
  const after = await figures(request, url);
  await expect
    .poll(() =>
      amounts(page.locator('dl[aria-label="How it adds up"]').locator("..")),
    )
    .toContain(Math.abs(after.summary.freeToSpendCents));

  // A refused change goes back and says so.
  await page.route("**/api/v1/budgets/*", (route) =>
    route.fulfill({
      status: 400,
      json: { error: { code: "validation_error", message: "Not today." } },
    }),
  );
  await edit(page, id, "1", "This month only");
  await drawer(page).getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByText("Not today.")).toBeVisible();
  await expect.poll(() => amounts(line(page, id))).toContain(45050);
});

test("merging shows what will move, and Undo brings it back", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const before = await figures(request, url);
  const coffee = before.id("Coffee");
  const restaurants = before.id("Restaurants");
  const usage = await (
    await request.get(`${url}/api/v1/categories/${coffee}/usage`)
  ).json();
  await page.goto(url + "/budgets");
  await page.getByRole("button", { name: "Manage Food" }).click();
  const form = drawer(page);
  await form.getByRole("combobox", { name: "Group or category" }).click();
  await page.getByRole("option", { name: "Coffee" }).click();
  await form.getByRole("combobox", { name: "Action" }).click();
  await page.getByRole("option", { name: "Merge" }).click();
  await expect(form.getByRole("button", { name: "Merge" })).toBeDisabled();
  await form.getByRole("combobox", { name: "Move contents to" }).click();
  await page.getByRole("option", { name: "Restaurants" }).click();
  const preview = form.locator("[data-preview]");
  await expect(preview).toContainText(
    `${usage.transactions} transactions move to Restaurants.`,
  );
  expect(await amounts(preview)).toEqual([
    before.item("Coffee").netSpendCents,
    before.item("Coffee").budgetCents,
  ]);
  await form.getByRole("button", { name: "Merge" }).click();

  await expect(line(page, coffee)).toHaveCount(0);
  const sum =
    before.item("Coffee").netSpendCents +
    before.item("Restaurants").netSpendCents;
  await expect.poll(() => amounts(line(page, restaurants))).toContain(sum);

  await undo(page, "Merged Coffee");
  await expect(line(page, coffee)).toBeVisible();
  await expect
    .poll(async () => (await figures(request, url)).budgets)
    .toEqual(before.budgets);
});

test("by keyboard: reorder, then switch budgeting off and on", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const before = await figures(request, url);
  const food = before.groups.find((g) => g.name === "Food")!;
  const names = async () =>
    (await figures(request, url)).groups
      .find((g) => g.name === "Food")!
      .categories.map((c) => c.name);
  await page.goto(url + "/budgets");
  await expect(line(page, before.id("Coffee"))).toBeVisible();

  await page.getByRole("button", { name: "Manage Food" }).press("Enter");
  await drawer(page).getByRole("button", { name: "Reorder" }).press("Enter");
  await drawer(page).getByRole("combobox", { name: "Reorder" }).press("Enter");
  const option = page.getByRole("option", { name: "Categories in Food" });
  await expect(option).toBeVisible();
  await page.keyboard.type("Categories in Food");
  await page.keyboard.press("Enter");
  const handle = drawer(page).getByRole("button", { name: /^Move Coffee\./ });
  await handle.focus();
  await page.keyboard.press("ArrowUp");
  await expect(handle).toBeFocused();
  await page.keyboard.press("ArrowUp");
  const first = food.categories.map((c) => c.name);
  await expect
    .poll(names)
    .toEqual(["Coffee", ...first.filter((n) => n !== "Coffee")]);
  await page.keyboard.press("Escape");
  const rows = page
    .getByRole("region", { name: "Food" })
    .locator("[data-line]");
  await expect(rows.first()).toHaveAttribute("data-line", before.id("Coffee"));

  const toggle = page.getByRole("switch", { name: /Use budgets/ });
  await toggle.press("Space");
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText("Monthly average")).toBeVisible();
  const off = await figures(request, url);
  expect(off.summary.mode).toBe("no-budget");
  await expect
    .poll(async () => (await amounts(page.locator("main"))).slice(0, 3))
    .toEqual([
      off.summary.nonRecurringSpendCents,
      off.summary.averageCents,
      off.summary.averagePaceCents,
    ]);
  // The amounts are kept.
  expect(off.item("Coffee").budgetCents).toBe(
    before.item("Coffee").budgetCents,
  );
  await toggle.press("Space");
  await expect(line(page, before.id("Coffee"))).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true });

  test("the answer is in view and unbudgeted spending gets a budget", async ({
    demo,
    page,
    request,
  }) => {
    const url = await demo();
    const before = await figures(request, url);
    const id = before.id("Groceries");
    // Take the budget away, so there is spending without one.
    await request.delete(
      `${url}/api/v1/budgets/${id}?month=2025-03&scope=from-now-on`,
      { headers: { origin: url } },
    );
    const cleared = await figures(request, url);
    expect(cleared.item("Groceries").budgeted).toBe(false);
    await page.goto(url + "/budgets");
    await expect(
      page.locator('dl[aria-label="How it adds up"]'),
    ).toBeInViewport({ ratio: 1 });
    const row = page.locator(`[data-unbudgeted="${id}"]`);
    expect(await amounts(row)).toEqual([
      cleared.item("Groceries").netSpendCents,
    ]);
    await row.getByRole("button", { name: /Set a budget/ }).tap();
    await drawer(page).getByLabel("Monthly budget").fill("325");
    await drawer(page).getByRole("button", { name: "From now on" }).tap();
    await drawer(page).getByRole("button", { name: "Save budget" }).tap();
    await expect(row).toHaveCount(0);
    await expect.poll(() => amounts(line(page, id))).toContain(32500);
    expect((await figures(request, url)).item("Groceries").budgetCents).toBe(
      32500,
    );
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBe(0);
  });
});
