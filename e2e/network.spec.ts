// A self-hosted money app asks nothing of anyone else: fonts, scripts and
// styles all come from its own origin.
import type { Page } from "@playwright/test";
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
  // Shortcuts rest until the calendar, a dialog too, has finished closing.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.waitForLoadState("networkidle");

  expect(requests).toBeGreaterThan(20);
  expect(elsewhere).toEqual([]);
});

/** Every finished request for a script or stylesheet, with its size as sent. */
function code(page: Page) {
  const files = new Map<string, number>();
  const waiting: Promise<void>[] = [];
  page.on("requestfinished", (request) => {
    const { pathname } = new URL(request.url());
    if (!/^\/assets\/.*\.(js|css)$/.test(pathname)) return;
    waiting.push(
      (async () => {
        const encoding = await (
          await request.response()
        )?.headerValue("content-encoding");
        const { responseBodySize } = await request.sizes();
        if (responseBodySize > 1500) expect(encoding, pathname).toBe("br");
        files.set(pathname, responseBodySize);
      })(),
    );
  });
  return {
    files,
    settled: async () => {
      await page.waitForLoadState("networkidle");
      await Promise.all(waiting);
    },
  };
}

test("the first page is small, and each screen brings its own code", async ({
  demo,
  page,
}) => {
  const url = await demo();
  const { files, settled } = code(page);
  await page.goto(url + "/");
  await expect(page.locator("[data-chart=ready]").first()).toBeVisible();
  await settled();
  const size = (test: (name: string) => boolean) =>
    [...files].reduce((n, [name, bytes]) => (test(name) ? n + bytes : n), 0);
  const charts = (name: string) => name.includes("/echarts-");
  expect(size((name) => !charts(name))).toBeLessThan(230_000);
  expect(size(charts)).toBeLessThan(180_000);

  for (const screen of [
    "Transactions",
    "Budgets",
    "Recurring",
    "Accounts",
    "Cash flow",
    "Dashboards",
  ]) {
    const before = files.size;
    await page
      .getByRole("navigation")
      .getByRole("link", { name: screen })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(screen.toLowerCase().slice(0, 4)));
    await settled();
    await expect.poll(() => files.size, screen).toBeGreaterThan(before);
  }
});

test("a month seen a moment ago is not asked for again", async ({
  demo,
  page,
}) => {
  const url = await demo();
  await page.goto(url + "/budgets");
  const month = page.locator("main");
  const go = async (button: string, name: string) => {
    await page.getByRole("button", { name: button }).click();
    await expect(month.getByText(name).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
  };
  await expect(month.getByText("March 2026").first()).toBeVisible();
  await go("Previous month", "February 2026");
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) asked.push(request.url());
  });
  await go("Next month", "March 2026");
  await go("Previous month", "February 2026");
  expect(asked).toEqual([]);

  // Coming back to the window reads what is on screen again.
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  await expect.poll(() => asked.length).toBeGreaterThan(0);
});
