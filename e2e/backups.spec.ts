// Settings makes a backup through the real server, and its states hold at both
// widths in both themes.
import { test, expect, open } from "./support/app.ts";

test("back up now from Settings adds a copy to the list", async ({ page }) => {
  await open(page, "/settings");
  await page.getByRole("button", { name: "Back up now" }).click();
  await expect(page.getByText("Last backup")).toBeVisible();
  await expect(page.getByRole("heading", { name: /seven days/ })).toBeVisible();
  await expect(page.getByText(/checked when saved/)).toBeVisible();
  await page.getByText("How to restore a backup").click();
  await expect(
    page.getByText(/restore \S+budget|restore \S+example\.db\/\S+\.db/),
  ).toBeVisible();
});

test("a failed backup says why and keeps the button", async ({ page }) => {
  await page.route("**/api/v1/backups", async (route) => {
    const post = route.request().method() === "POST";
    await route.fulfill({
      status: post ? 500 : 200,
      json: post
        ? { error: { code: "backup_failed", message: "The disk is full." } }
        : {
            folder: "/backups/budget-buddy.db",
            items: [],
            lastAttempt: null,
            warning: "missing",
          },
    });
  });
  await open(page, "/settings");
  await page.getByRole("button", { name: "Back up now" }).click();
  await expect(page.getByText("The disk is full.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Back up now" })).toBeEnabled();
});
