// The strict policy item 6 will send: scripts, styles and fonts from this origin
// only. Every page, chart and overlay must load without a violation.
import {
  test,
  expect,
  open,
  everyPage,
  gallery,
  sample,
  cspViolations,
  CONTENT_SECURITY_POLICY,
} from "./support/app.ts";

test("every page is served with the strict policy and no violation", async ({
  page,
}) => {
  let seen = 0;
  for (const path of everyPage) {
    await open(page, path);
    seen++;
    expect(await cspViolations(page), path).toEqual([]);
  }
  expect(seen).toBe(everyPage.length);
});

test("charts and overlays keep the policy", async ({ page }) => {
  await open(page, gallery);
  await expect(page.locator("[data-chart=ready]")).toHaveCount(5);
  expect(await cspViolations(page)).toEqual([]);

  for (const name of [
    "Open drawer",
    "Open dialog",
    "Disconnect…",
    "Row actions",
    "Popover",
    "Open command palette",
    "Filter",
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(
      page
        .getByRole("dialog")
        .or(page.getByRole("alertdialog"))
        .or(page.getByRole("menu"))
        .first(),
    ).toBeVisible();
    expect(await cspViolations(page), name).toEqual([]);
    await page.keyboard.press("Escape");
  }

  await page.getByRole("button", { name: /Mar 1 – Mar 10/ }).click();
  await expect(page.getByRole("grid")).toBeVisible();
  expect(await cspViolations(page), "calendar").toEqual([]);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Show toast" }).click();
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeVisible();
  expect(await cspViolations(page), "toast").toEqual([]);

  await page.keyboard.press("?");
  await expect(
    page.getByRole("dialog", { name: "Keyboard shortcuts" }),
  ).toBeVisible();
  expect(await cspViolations(page), "shortcuts").toEqual([]);
});

test("the sample overview charts keep the policy", async ({ page }) => {
  await open(page, sample);
  await expect(page.locator("[data-chart=ready]")).toHaveCount(1);
  expect(await cspViolations(page)).toEqual([]);
});

test("the server sends the expected policy header", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toBe(
    CONTENT_SECURITY_POLICY,
  );
});
