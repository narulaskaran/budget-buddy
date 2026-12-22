// A self-hosted money app asks nothing of anyone else: fonts, scripts and
// styles all come from its own origin.
import { test, expect, open, everyPage, gallery } from "./support/app.ts";

test("every request stays on this server", async ({ page, origin }) => {
  const elsewhere: string[] = [];
  let requests = 0;
  page.context().on("request", (request) => {
    requests++;
    const url = new URL(request.url());
    if (url.protocol !== "data:" && url.origin !== origin)
      elsewhere.push(request.url());
  });

  for (const path of everyPage) await open(page, path);

  // The parts that load only when asked for.
  await open(page, gallery);
  await page.getByRole("button", { name: "Open command palette" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Mar 1 – Mar 10/ }).click();
  await expect(page.getByRole("grid")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.waitForLoadState("networkidle");

  expect(requests).toBeGreaterThan(20);
  expect(elsewhere).toEqual([]);
});
