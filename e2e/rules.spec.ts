// The Rules screen on the demo household, against the API's own answers.
import { AxeBuilder } from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import { test, expect } from "./support/app.ts";

interface Rule {
  id: string;
  enabled: boolean;
  stop: boolean;
  conditions: { all?: unknown[]; any?: unknown[] };
  actions: { categoryId?: string; tags?: string[] };
}
async function get<T>(api: APIRequestContext, url: string): Promise<T> {
  const response = await api.get(url);
  expect(response.ok(), url).toBe(true);
  return response.json() as Promise<T>;
}
const stored = async (api: APIRequestContext, base: string) =>
  (await get<{ items: Rule[] }>(api, `${base}/api/v1/rules`)).items;
const total = async (api: APIRequestContext, base: string, query: string) =>
  (
    await get<{ count: number }>(
      api,
      `${base}/api/v1/transactions/totals?${query}`,
    )
  ).count;
const categoryId = async (api: APIRequestContext, base: string, name: string) =>
  (
    await get<{ items: { categories: { id: string; name: string }[] }[] }>(
      api,
      `${base}/api/v1/category-groups?limit=100`,
    )
  ).items
    .flatMap((group) => group.categories)
    .find((category) => category.name === name)!.id;

const lines = (page: Page) => page.locator("[data-rule]");
const order = (page: Page) =>
  lines(page).evaluateAll((all) => all.map((el) => el.dataset.rule));
const drawer = (page: Page) => page.getByRole("dialog", { name: /rule$|past/ });
async function choose(page: Page, label: string, option: string, nth = 0) {
  await drawer(page).getByRole("combobox", { name: label }).nth(nth).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("the list says each rule in order and how often it applied", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.goto(url + "/rules");
  const rules = await stored(request, url);
  await expect(lines(page)).toHaveCount(rules.length);
  expect(await order(page)).toEqual(rules.map((rule) => rule.id));
  await expect(lines(page).first()).toContainText(
    "When the merchant starts with Station and the amount is $20 or less, set the category to",
  );
  const { items } = await get<{
    items: { id: string; matched: number; applied: number }[];
  }>(request, `${url}/api/v1/rules/counts`);
  expect(items).toHaveLength(2);
  for (const { id, applied, matched } of items) {
    expect(applied).toBe(matched);
    await expect(page.locator(`[data-rule="${id}"]`)).toContainText(
      `Applied to ${applied} transactions`,
    );
  }
  await expect(lines(page).nth(2)).toContainText("Off, so");
  await expect(lines(page).nth(2).getByRole("switch")).not.toBeChecked();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("a rule is written with a live preview, applied to history and undone", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const restaurants = await categoryId(request, url, "Restaurants");
  const gifts = await categoryId(request, url, "Other shopping");
  const noodles = await total(request, url, "search=noodle");
  expect(noodles).toBeGreaterThan(5);
  const mine = (
    await get<{ items: { id: string }[] }>(
      request,
      `${url}/api/v1/transactions?search=noodle&limit=1`,
    )
  ).items[0]!.id;
  const changed = await request.patch(`${url}/api/v1/transactions/${mine}`, {
    data: { categoryId: restaurants },
    headers: { origin: url },
  });
  expect(changed.ok()).toBe(true);

  await page.goto(url + "/rules");
  await page.getByRole("button", { name: "New rule" }).click();
  const box = drawer(page);
  await box.getByLabel("Text to look for").fill("NOODLE");
  await expect(box.locator("[data-matches]")).toHaveText(
    `Matches ${noodles} transactions`,
  );
  await expect(box.getByRole("button", { name: "Save rule" })).toBeDisabled();
  await box.locator("[data-category-field]").click();
  await page
    .getByRole("option", { name: "Other shopping", exact: true })
    .click();
  await expect(box.locator("[data-would-change]")).toHaveText(
    `${noodles - 1} would change.`,
  );
  const sample = box.locator("[data-sample]").first();
  await expect(sample).toContainText("Restaurants");
  await expect(sample).toContainText("Other shopping");
  // The one filed by hand is left alone, and says why.
  await expect(box.locator(`[data-held="${mine}"]`)).toContainText(
    "You chose its category.",
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await expect(
    box.getByText(`Also change ${noodles - 1} transactions already here?`),
  ).toBeVisible();
  await box.getByRole("button", { name: "Save and update" }).click();
  await expect(box).toBeHidden();
  await expect(lines(page)).toHaveCount(4);
  await expect(lines(page).last()).toContainText(
    `Applied to ${noodles - 1} of the ${noodles} transactions it matches`,
  );
  const filed = `search=noodle&categories=${gifts}`;
  expect(await total(request, url, filed)).toBe(noodles - 1);

  // The update, then the rule itself: two steps back.
  await page
    .locator(".toast", { hasText: `Updated ${noodles - 1}` })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect.poll(async () => total(request, url, filed)).toBe(0);
  // The rule is still there, and says the past does not follow it.
  await expect(
    page.getByText(`${noodles - 1} transactions from before don’t follow`),
  ).toBeVisible();
  await page.getByRole("button", { name: "See what would change" }).click();
  await drawer(page)
    .getByRole("button", { name: `Update ${noodles - 1} transactions` })
    .click();
  await expect.poll(async () => total(request, url, filed)).toBe(noodles - 1);
});

test("rules move, switch, change and go by keyboard alone, and come back", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.goto(url + "/rules");
  await expect(lines(page)).toHaveCount(3);
  const before = await stored(request, url);
  const [a, b, c] = before.map((rule) => rule.id);

  await page.locator(`[data-handle="${a}"]`).focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => order(page)).toEqual([b, a, c]);
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => order(page)).toEqual([b, c, a]);
  await expect(page.locator(`[data-handle="${a}"]`)).toBeFocused();
  await expect
    .poll(async () => (await stored(request, url)).map((rule) => rule.id))
    .toEqual([b, c, a]);

  await page.locator(`[data-rule="${b}"]`).getByRole("switch").focus();
  await page.keyboard.press("Space");
  await expect
    .poll(async () => (await stored(request, url))[0]!.enabled)
    .toBe(false);

  await page.locator(`[data-rule="${a}"] button`).first().focus();
  await page.keyboard.press("Enter");
  const skip = drawer(page).getByRole("switch", { name: /Skip the rules/ });
  await skip.focus();
  await page.keyboard.press("Space");
  await drawer(page).getByLabel("Text to look for").focus();
  await page.keyboard.press("End");
  await page.keyboard.type(" Kiosk");
  await expect(drawer(page).locator("[data-matches]")).toHaveText(
    "Matches 1 transaction",
  );
  // Fewer matches than before: the others would go back to the bank's word.
  await expect(drawer(page).getByText(/Also change/)).toBeVisible();
  await drawer(page).getByRole("button", { name: "Only new ones" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(`[data-rule="${a}"]`)).toContainText(
    "Station Kiosk",
  );
  await expect
    .poll(async () => (await stored(request, url))[2]!.stop)
    .toBe(true);

  await page.locator(`[data-rule="${a}"] button`).first().focus();
  await page.keyboard.press("Enter");
  await drawer(page).getByRole("button", { name: "Delete this rule" }).focus();
  await page.keyboard.press("Enter");
  await expect(lines(page)).toHaveCount(2);
  await expect.poll(async () => (await stored(request, url)).length).toBe(2);
  await page
    .locator(".toast", { hasText: "Rule deleted" })
    .getByRole("button", { name: "Undo" })
    .focus();
  await page.keyboard.press("Enter");
  await expect(lines(page)).toHaveCount(3);
  await expect.poll(async () => (await stored(request, url)).length).toBe(3);
});

test("a rule is dragged past taller ones, with a finger's width of phone", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(url + "/rules");
  await expect(lines(page)).toHaveCount(3);
  const [a, b, c] = (await stored(request, url)).map((rule) => rule.id);
  const handle = (await page.locator(`[data-handle="${c}"]`).boundingBox())!;
  const first = (await lines(page).first().boundingBox())!;
  await page.mouse.move(handle.x + 10, handle.y + 10);
  await page.mouse.down();
  for (let y = handle.y; y > first.y; y -= 12)
    await page.mouse.move(handle.x + 10, y);
  await expect.poll(() => order(page)).toEqual([c, a, b]);
  await page.mouse.up();
  await expect
    .poll(async () => (await stored(request, url)).map((rule) => rule.id))
    .toEqual([c, a, b]);
  await page.locator(`[data-rule="${c}"] button`).first().click();
  await expect(drawer(page).locator("[data-matches]")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("a rule made from a transaction starts with sensible values", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const [row] = (
    await get<{ items: { id: string; merchant: string }[] }>(
      request,
      `${url}/api/v1/transactions?search=taco&limit=1`,
    )
  ).items;
  const { count } = await get<{ count: number }>(
    request,
    `${url}/api/v1/transactions/totals?search=taco`,
  );
  await page.goto(`${url}/transactions/${row!.id}`);
  await page.getByRole("link", { name: "Always do this" }).click();
  await expect(page).toHaveURL(`${url}/rules?from=${row!.id}`);
  const box = drawer(page);
  await expect(box.getByLabel("Text to look for")).toHaveValue(row!.merchant);
  await expect(box.locator("[data-category-field]")).toHaveText("Restaurants");
  await expect(box.locator("[data-matches]")).toHaveText(
    `Matches ${count} transactions`,
  );
  await box.getByRole("button", { name: "Save rule" }).click();
  await expect(lines(page)).toHaveCount(4);
  await expect(page).toHaveURL(url + "/rules");
});

test("a pattern that cannot be used says so, and a refusal puts it back", async ({
  demo,
  page,
}) => {
  const url = await demo();
  await page.goto(url + "/rules");
  await page.getByRole("button", { name: "New rule" }).click();
  await choose(page, "Compare", "matches the pattern");
  await drawer(page).getByLabel("Pattern").fill("(");
  await expect(drawer(page).getByRole("alert")).toContainText("not valid");
  await expect(
    drawer(page).getByRole("button", { name: "Save rule" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toBeHidden();

  await page.route("**/api/v1/rules/*", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({
          status: 500,
          json: { error: { code: "internal", message: "It broke." } },
        })
      : route.continue(),
  );
  const first = lines(page).first().getByRole("switch");
  await first.click();
  await expect(page.getByText("Couldn’t save that change")).toBeVisible();
  await expect(first).toBeChecked();
});

test("with no rules yet it says what they are for, and a failure can be retried", async ({
  demo,
  page,
}) => {
  const url = await demo({ state: "empty" });
  await page.goto(url + "/rules");
  await expect(page.getByText("Let the filing do itself")).toBeVisible();
  let fail = true;
  await page.route("**/api/v1/rules?*", (route) =>
    fail ? route.abort() : route.continue(),
  );
  await page.reload();
  await expect(page.getByText("Couldn’t load your rules")).toBeVisible({
    timeout: 20_000,
  });
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Let the filing do itself")).toBeVisible();
});
