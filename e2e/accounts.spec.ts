// The Accounts screen on the demo household: what it shows is what the API says.
import { AxeBuilder } from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import { formatMoney, type MoneyKind } from "../apps/web/src/lib/money.ts";
import { expect, settled, test } from "./support/app.ts";

const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.map((v) => [
    v.id,
    v.nodes.map((n) => n.target),
  ]);

const read = async (request: APIRequestContext, url: string) =>
  (await request.get(url)).json();

/** The figures shown inside a locator, as written for eyes. */
const figures = (page: Page, selector: string) =>
  page.locator(`${selector} [data-money] > [aria-hidden]`).allTextContents();

const written = (
  cents: number | null,
  kind: MoneyKind = "balance",
  display: "auto" | "always" = "always",
) => formatMoney(cents, kind, display);

const accountsOf = async (request: APIRequestContext, url: string) =>
  (
    await read(
      request,
      url + "/api/v1/account-groups?includeHidden=true&includeClosed=true",
    )
  ).groups.flatMap((g: { items: unknown[] }) => g.items) as {
    id: string;
    kind: string;
    displayName: string;
    currency: string;
    balanceCents: number;
  }[];

test("every figure is the API's", async ({ demo, page, request }) => {
  const url = await demo();
  await page.goto(url + "/accounts");
  await expect(page.locator("[data-chart=ready]")).toBeVisible();
  const worth = await read(request, url + "/api/v1/net-worth");
  const history = await read(
    request,
    url + "/api/v1/net-worth/history?from=2025-09-30&interval=month",
  );
  expect(await figures(page, "[data-figure=balance]")).toEqual([
    written(worth.totalCents, "balance", "auto"),
  ]);
  expect(await figures(page, "[data-figure=change]")).toEqual([
    written(history.change.cents, "delta"),
  ]);
  expect(await figures(page, "[data-figure=assets]")).toEqual([
    written(worth.assetsCents, "balance", "auto"),
  ]);
  expect(await figures(page, "[data-figure=debts]")).toEqual([
    written(worth.debtsCents, "balance", "auto"),
  ]);
  const changes = page
    .getByRole("heading", { name: /What changed/ })
    .locator("xpath=..");
  expect(
    (
      await changes.locator("[data-money] > [aria-hidden]").allTextContents()
    ).sort(),
  ).toEqual(
    [
      ...Object.values<number>(history.change.byKind),
      history.change.joinedCents,
    ]
      .map((cents) => written(cents, "delta"))
      .sort(),
  );

  const accounts = await accountsOf(request, url);
  await expect(page.locator("[data-account]")).toHaveCount(accounts.length);
  for (const account of accounts) {
    const row = page.locator(`[data-account="${account.id}"]`);
    if (account.currency === "USD")
      await expect(
        row.locator("[data-money] > [aria-hidden]").last(),
      ).toHaveText(written(account.balanceCents));
    else
      await expect(row).toContainText(
        `${account.currency} ${written(account.balanceCents).slice(1)}`,
      );
  }

  const { items } = await read(request, url + "/api/v1/holdings");
  for (const [key, field, kind] of [
    ["value", "valueCents", "balance"],
    ["cost", "costBasisCents", "balance"],
    ["gain", "gainCents", "delta"],
  ] as const)
    expect((await figures(page, `[data-holding=${key}]`)).sort()).toEqual(
      items.map((h: Record<string, number>) => written(h[field]!, kind)).sort(),
    );

  // An estimated line is dashed, and the chart says so in words.
  await expect(
    page.locator("[data-kind=trend] path[stroke-dasharray]").first(),
  ).toBeAttached();
  await expect(page.getByText("Estimated from transactions")).toBeVisible();
  expect(await violations(page)).toEqual([]);

  const checking = accounts.find((a) => a.displayName === "Everyday checking")!;
  const balances = await read(
    request,
    `${url}/api/v1/accounts/${checking.id}/balances?from=2025-09-30&interval=month`,
  );
  await page.locator(`[data-account="${checking.id}"]`).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    checking.displayName,
  );
  await expect(page.locator("[data-row]")).toHaveCount(12);
  expect(await figures(page, "[data-figure=balance]")).toEqual([
    written(checking.balanceCents, "balance", "auto"),
  ]);
  expect(await figures(page, "[data-figure=change]")).toEqual([
    written(balances.change.cents, "delta"),
  ]);
  expect(await violations(page)).toEqual([]);
  await page.getByRole("link", { name: /Search these/ }).click();
  await expect(page).toHaveURL(`${url}/transactions?accounts=${checking.id}`);
  await settled(page);
});

test("a rename shows at once, undoes, and goes back if refused", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const card = (await accountsOf(request, url)).find(
    (a) => a.displayName === "Everyday card",
  )!;
  const name = async () =>
    (await read(request, `${url}/api/v1/accounts/${card.id}`)).displayName;
  await page.goto(`${url}/accounts/${card.id}`);
  const title = page.getByRole("heading", { level: 1 });
  const rename = async (to: string) => {
    await page.getByRole("button", { name: "Manage account" }).click();
    await page.getByLabel("Account name").fill(to);
    await page.getByRole("button", { name: "Save account" }).click();
  };
  await rename("Groceries card");
  await expect(title).toHaveText("Groceries card");
  await expect.poll(name).toBe("Groceries card");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(title).toHaveText("Everyday card");
  await expect.poll(name).toBe("Everyday card");

  await page.route("**/api/v1/accounts/*", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({
          status: 400,
          json: { error: { code: "validation_error", message: "Refused." } },
        })
      : route.continue(),
  );
  await rename("Nope");
  await expect(page.getByText("Couldn’t save that change")).toBeVisible();
  await expect(title).toHaveText("Everyday card");
});

test("a car is added, revalued and counted in net worth", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const total = async () =>
    (await read(request, url + "/api/v1/net-worth")).totalCents as number;
  const before = await total();
  const headline = async (cents: number) =>
    expect(
      page.locator("[data-figure=balance] [data-money] > [aria-hidden]"),
    ).toHaveText(written(cents, "balance", "auto"));
  await page.goto(url + "/accounts");
  await page.getByRole("button", { name: "Add account" }).click();
  await page.getByLabel("Account name").fill("Hatchback");
  await page.getByRole("combobox", { name: "Kind" }).click();
  await page.getByRole("option", { name: "Car" }).click();
  await page.getByLabel("Value").fill("9,500");
  await page.getByRole("button", { name: "Save account" }).click();
  await expect.poll(total).toBe(before + 9_500_00);
  await headline(before + 9_500_00);

  await page.getByRole("link", { name: /Hatchback/ }).click();
  await page.getByRole("button", { name: "Manage account" }).click();
  await page.getByLabel("Value").fill("9,000.50");
  await page.getByRole("button", { name: "Save account" }).click();
  await expect.poll(total).toBe(before + 9_000_50);
  await expect(
    page.locator("[data-figure=balance] [data-money] > [aria-hidden]"),
  ).toHaveText("$9,000.50");
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(total).toBe(before + 9_500_00);
  await expect(
    page.locator("[data-figure=balance] [data-money] > [aria-hidden]"),
  ).toHaveText("$9,500");
});

test("by keyboard: open an account, close it and reopen it", async ({
  demo,
  page,
}) => {
  const url = await demo();
  await page.goto(url + "/accounts");
  const link = page.getByRole("link", { name: /Travel card/ });
  await expect(link).toBeVisible();
  const reach = async (target: ReturnType<Page["getByRole"]>) => {
    for (let i = 0; i < 60; i++) {
      if (await target.evaluate((el) => el === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    throw Error("Tab never reached it");
  };
  await reach(link);
  await page.keyboard.press("Enter");
  const manage = page.getByRole("button", { name: "Manage account" });
  await expect(manage).toBeVisible();
  for (const [action, note] of [
    ["Close account", true],
    ["Reopen account", false],
  ] as const) {
    await reach(manage);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Manage account" });
    await expect(dialog).toBeVisible();
    await reach(dialog.getByRole("button", { name: action }));
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/Closed Mar 18/)).toHaveCount(note ? 1 : 0);
  }
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true });
  test("the answer is in view and an account is a tap away", async ({
    demo,
    page,
  }) => {
    const url = await demo();
    await page.goto(url + "/accounts");
    await expect(page.locator("[data-chart=ready]")).toBeVisible();
    await expect(page.locator("[data-figure=balance]")).toBeInViewport();
    const fits = () =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      );
    expect(await fits()).toBe(true);
    await page.getByRole("link", { name: /Brokerage/ }).tap();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Brokerage",
    );
    await expect(
      page.getByRole("heading", { name: "Investment activity" }),
    ).toBeVisible();
    expect(await fits()).toBe(true);
    await page.getByRole("button", { name: "← Accounts" }).tap();
    await expect(page.locator("[data-figure=balance]")).toBeVisible();
  });
});
