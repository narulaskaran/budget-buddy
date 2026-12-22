import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "./support/app.ts";

test("built app renders", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Budget Buddy");
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
