// Code that is slow or never arrives: the page keeps its shape and says what
// happened, and nothing is left blank or unhandled.
import type { Page } from "@playwright/test";
import { test, expect, open, gallery, sample } from "./support/app.ts";

const chunk = (name: string) => new RegExp(`/assets/${name}-[\\w-]+\\.js$`);

/** Fail a chunk; `restore` lets it through again. */
async function block(page: Page, pattern: RegExp) {
  let blocked = 0;
  await page.route(pattern, (route) => {
    blocked++;
    return route.abort();
  });
  return {
    count: () => blocked,
    restore: () => page.unroute(pattern),
  };
}

/** Errors nothing handled. */
function unhandled(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

for (const [name, path, heading] of [
  ["gallery", gallery, "Gallery"],
  ["overview", sample, "Overview"],
] as const) {
  test(`a slow ${name} page shows its shape while it loads`, async ({
    page,
  }) => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(chunk(name), async (route) => {
      await gate;
      await route.continue();
    });
    await page.goto(path, { waitUntil: "commit" });
    await expect(page.getByRole("status")).toContainText("Loading the page");
    await expect(page.locator("main .skeleton").first()).toBeVisible();
    release();
    await expect(
      page.getByRole("heading", { level: 1, name: heading }),
    ).toBeVisible();
  });

  test(`a ${name} page that cannot load says so and can be retried`, async ({
    page,
  }) => {
    const errors = unhandled(page);
    const blocked = await block(page, chunk(name));
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Something broke on this page" }),
    ).toBeVisible();
    expect(blocked.count()).toBeGreaterThan(0);
    await blocked.restore();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: heading }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
}

const notices = (page: Page) =>
  page.getByRole("region", { name: "Notifications" });

test("overlays that cannot load leave the page as it was", async ({ page }) => {
  const errors = unhandled(page);
  const palette = await block(page, chunk("command-palette"));
  const help = await block(page, chunk("shortcut-help"));
  await open(page, "/");
  // Past the idle preload, whose failure must be quiet.
  await expect.poll(palette.count).toBeGreaterThan(0);
  await expect.poll(help.count).toBeGreaterThan(0);
  await expect(notices(page).getByText(/Couldn’t open/)).toHaveCount(0);

  await page.keyboard.press("Control+k");
  await expect(notices(page).getByText("Couldn’t open search")).toBeVisible();
  await page.keyboard.press("?");
  await expect(
    notices(page).getByText("Couldn’t open the shortcuts"),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
  expect(errors).toEqual([]);

  await palette.restore();
  // An urgent toast is announced once and hidden from the tree until focused.
  const reload = page.getByRole("button", {
    name: "Reload",
    includeHidden: true,
  });
  const loaded = page.waitForEvent("load");
  await reload.first().click();
  await loaded;
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog").getByRole("combobox")).toBeVisible();
});

test("the phone menu that cannot load says so", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = unhandled(page);
  await block(page, chunk("more-sheet"));
  await open(page, "/");
  await page.getByRole("button", { name: "More" }).click();
  await expect(notices(page).getByText("Couldn’t open the menu")).toBeVisible();
  await expect(page.getByRole("button", { name: "More" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a calendar that cannot load keeps the ready-made ranges", async ({
  page,
}) => {
  const errors = unhandled(page);
  const calendar = await block(page, chunk("calendar"));
  await open(page, gallery);
  await page.getByRole("button", { name: /Mar 1 – Mar 10/ }).click();
  const picker = page.getByRole("dialog", { name: "Choose dates" });
  await expect(picker.getByRole("alert")).toContainText(
    "Couldn’t load the calendar",
  );
  expect(calendar.count()).toBeGreaterThan(0);
  await picker.getByRole("button", { name: "Last month" }).click();
  await expect(
    page.getByRole("button", { name: /Feb 1 – Feb 28/ }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("a chart library that cannot load leaves the figures", async ({
  page,
}) => {
  const errors = unhandled(page);
  const library = await block(page, chunk("echarts"));
  await page.goto(sample);
  await expect(page.getByRole("alert")).toContainText(
    "Couldn’t draw this chart",
  );
  await expect(
    page.getByRole("region", { name: /^Table: / }).locator("tbody tr"),
  ).toHaveCount(10);
  expect(library.count()).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
