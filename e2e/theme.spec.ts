// The right theme is on the page before the app's JavaScript runs, so there is
// nothing to flash.
import { test, expect, open } from "./support/app.ts";

const paper = { light: "rgb(244, 246, 251)", dark: "rgb(9, 15, 31)" };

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
