// The right theme is on the page before the app's JavaScript runs, so there is
// nothing to flash.
import { test, expect, open } from "./support/app.ts";

const paper = { light: "rgb(255, 255, 255)", dark: "rgb(9, 10, 12)" };

const cases = [
  { system: "light", stored: null, shows: "light" },
  { system: "dark", stored: null, shows: "dark" },
  { system: "light", stored: "dark", shows: "dark" },
  { system: "dark", stored: "light", shows: "light" },
] as const;

for (const { system, stored, shows } of cases) {
  test(`${stored ?? "system"} choice on a ${system} device paints ${shows} without the app`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: system });
    await page.addInitScript((value) => {
      if (value) localStorage.setItem("bb-theme", value);
    }, stored);
    // Without its bundle the app never starts: what shows is the first paint.
    let blocked = 0;
    await page.route("**/assets/*.js", (route) => {
      blocked++;
      return route.abort();
    });
    await page.goto("/");
    expect(blocked).toBeGreaterThan(0);
    await expect(page.locator("h1")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("data-theme", shows);
    await expect(page.locator("html")).toHaveCSS(
      "background-color",
      paper[shows],
    );
  });
}

test("charts read the theme once per change and draw once when fonts are in", async ({
  page,
}) => {
  await open(page, "/gallery");
  await expect(page.locator("[data-chart=ready]")).toHaveCount(5);
  const draws = await page
    .locator("[data-chart=ready]")
    .evaluateAll((all) =>
      all.map((el) => Number((el as HTMLElement).dataset.draws ?? 0)),
    );
  expect(draws.length).toBe(5);
  for (const n of draws) expect(n).toBe(1);

  const reads = await page.evaluate(async () => {
    const bag: Record<string, number> = {};
    const orig = CSSStyleDeclaration.prototype.getPropertyValue;
    CSSStyleDeclaration.prototype.getPropertyValue = function (name) {
      bag[name] = (bag[name] ?? 0) + 1;
      return orig.call(this, name);
    };
    const dark = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Dark",
    );
    dark!.click();
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    return bag;
  });
  expect(reads["--ink"]).toBe(1);
  expect(reads["--chart-1"]).toBe(1);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("[data-chart=ready]")).toHaveCount(5);
});

test("a chosen theme is kept, and system follows the device", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/settings");
  const html = page.locator("html");
  const theme = page.getByRole("main").getByRole("button", { name: "Dark" });

  await theme.click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");

  await page.getByRole("main").getByRole("button", { name: "System" }).click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveAttribute("data-theme", "dark");
});

test("sidebar and Settings share the theme choice", async ({ page, demo }) => {
  await page.goto((await demo()) + "/settings");
  await page.getByRole("button", { name: "Theme", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Theme" });
  await picker.getByRole("button", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("main").getByRole("button", { name: "Dark" }),
  ).toHaveAttribute("aria-pressed", "true");
});
