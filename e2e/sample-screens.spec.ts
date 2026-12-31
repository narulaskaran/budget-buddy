import { AxeBuilder } from "@axe-core/playwright";
import { test, expect, open } from "./support/app.ts";
for (const name of [
  "transactions",
  "transaction-drawer",
  "budgets",
  "accounts",
  "recurring",
  "cash-flow",
  "connections",
  "views",
  "dashboards",
]) {
  test("sample screen " + name, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/gallery/screens/" + name);
    await expect(page.getByLabel("Sample screen", { exact: true })).toHaveValue(
      name,
    );
    if (name === "transaction-drawer")
      await expect(page.getByRole("dialog")).toBeVisible();
    if (["accounts", "cash-flow", "budgets", "recurring"].includes(name))
      await expect(page.locator("main [data-money]").first()).toHaveCSS(
        "font-family",
        /IBM Plex Sans/,
      );
    if (name === "budgets")
      await expect(page.locator("[data-budget=used]").first()).toContainText(
        "All used",
      );
    if (name === "accounts")
      await expect(
        page.locator("[data-kind=trend] svg text").filter({ hasText: /^\$0$/ }),
      ).toHaveCount(0);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
      [],
    );
  });
}

test.describe("review on a phone", () => {
  test.use({
    hasTouch: true,
    viewport: { width: 360, height: 844 },
    reducedMotion: "reduce",
  });
  test("answers stay above navigation, secondary edits are under More", async ({
    page,
  }) => {
    await open(page, "/gallery/screens/transactions");
    await expect(
      page.getByRole("button", { name: "Shortcuts", exact: true }),
    ).toBeHidden();
    await page.getByRole("button", { name: /To review/ }).click();
    const bar = page.locator("[data-review-bar]");
    const bottom = await bar.evaluate(
      (el) => el.getBoundingClientRect().bottom,
    );
    expect(bottom).toBeCloseTo(
      await page
        .locator('nav[aria-label="Main"]:visible')
        .evaluate((el) => el.getBoundingClientRect().top),
      0,
    );
    await bar.getByRole("button", { name: "More" }).click();
    await expect(page.getByRole("menuitem", { name: "Note" })).toBeVisible();
    await page.keyboard.press("Escape");
    await bar.getByRole("button", { name: "Accept" }).click();
    await bar.getByRole("button", { name: "Spending" }).click();
    await bar.getByRole("button", { name: "Mark reviewed" }).click();
    await expect(bar).toContainText("2 left");
  });
});

test("compact pages center the heading and content together", async ({
  page,
  demo,
}) => {
  const url = await demo();
  await page.setViewportSize({ width: 1800, height: 900 });
  for (const [path, width] of [
    ["settings", 672],
    ["rules", 896],
    ["views", 896],
  ] as const) {
    await page.goto(url + "/" + path);
    await expect(page.locator("main h1")).toBeVisible();
    const main = await page.locator("main").boundingBox();
    const column = await page.locator("main > div").first().boundingBox();
    expect(column?.width).toBe(width);
    expect(column!.x + width / 2).toBeCloseTo(main!.x + main!.width / 2, 0);
  }
});
