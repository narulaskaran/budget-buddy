// Everything that opens can be opened, used and left with the keyboard, and
// focus is always visible and comes back to where it was.
import type { Locator, Page } from "@playwright/test";
import { test, expect, open, gallery, sample } from "./support/app.ts";

/** The focused element has a ring of its own, or its wrapper draws one. */
const focusShows = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    // Past the last stop, focus rests on the page itself.
    if (el === document.body) return "";
    const rings = (node: Element) => {
      const style = getComputedStyle(node);
      return (
        (style.outlineStyle !== "none" &&
          parseFloat(style.outlineWidth) >= 2) ||
        style.boxShadow.includes("inset")
      );
    };
    const shows =
      rings(el) ||
      (el.matches("input") && !!el.parentElement && rings(el.parentElement)) ||
      // Menu and list items are marked by their highlight.
      el.matches("[data-highlighted]");
    return shows ? "" : el.outerHTML.slice(0, 140);
  });

const hasFocus = (container: Locator) =>
  container.evaluate((el) => el.contains(document.activeElement));

/** Press the trigger, stay inside, leave with Escape, land back on it. */
async function visit(
  page: Page,
  trigger: Locator,
  overlay: Locator,
  modal: boolean,
) {
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(overlay).toBeVisible();
  await expect.poll(() => hasFocus(overlay)).toBe(true);
  if (modal) {
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(i % 3 === 2 ? "Shift+Tab" : "Tab");
      await expect.poll(() => hasFocus(overlay)).toBe(true);
    }
    await expect.poll(() => focusShows(page)).toBe("");
  }
  await page.keyboard.press("Escape");
  await expect(overlay).toBeHidden();
  await expect(trigger).toBeFocused();
}

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });

const overlays = [
  { name: "drawer", trigger: "Open drawer", role: "dialog", modal: true },
  { name: "dialog", trigger: "Open dialog", role: "dialog", modal: true },
  { name: "confirm", trigger: "Disconnect…", role: "alertdialog", modal: true },
  { name: "popover", trigger: "Popover", role: "dialog", modal: false },
  {
    name: "command palette",
    trigger: "Open command palette",
    role: "dialog",
    modal: true,
  },
  { name: "menu", trigger: "Row actions", role: "menu", modal: false },
] as const;

for (const { name, trigger, role, modal } of overlays) {
  test(`${name} by keyboard`, async ({ page }) => {
    await open(page, gallery);
    await visit(page, button(page, trigger), page.getByRole(role), modal);
  });
}

test("date picker by keyboard", async ({ page }) => {
  await open(page, gallery);
  const trigger = button(page, /Mar 1 – Mar 10/);
  await visit(page, trigger, page.getByRole("dialog"), false);
  await trigger.press("Enter");
  await page.getByRole("button", { name: "Last month" }).press("Enter");
  await expect(button(page, /Feb 1 – Feb 28/)).toBeVisible();
});

test("a menu is walked with the arrows, submenus included", async ({
  page,
}) => {
  await open(page, gallery);
  await button(page, "Filter").press("Enter");
  await expect(page.getByRole("menuitem", { name: "Category" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Account" })).toBeFocused();
  await expect.poll(() => focusShows(page)).toBe("");
  await page.keyboard.press("ArrowRight");
  const account = page.getByRole("menu", { name: "Account" });
  await expect(account).toBeVisible();
  await expect.poll(() => hasFocus(account)).toBe(true);
  const chosen = await page.evaluate(() => document.activeElement!.textContent);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(
    page.getByRole("group", { name: `Account is ${chosen}` }),
  ).toBeVisible();
  await expect(button(page, "Filter")).toBeFocused();
});

for (const path of ["/settings", gallery, sample]) {
  test(`every tab stop on ${path} is visibly focused`, async ({ page }) => {
    await open(page, path);
    const unmarked: string[] = [];
    const stops = new Set<string>();
    for (let i = 0; i < 45; i++) {
      await page.keyboard.press("Tab");
      stops.add(await page.evaluate(() => document.activeElement!.outerHTML));
      const missing = await focusShows(page);
      if (missing) unmarked.push(missing);
    }
    expect(unmarked).toEqual([]);
    expect(stops.size).toBeGreaterThan(10);
  });
}

test("moving between pages sets the title and lands on the heading", async ({
  page,
}) => {
  await open(page, "/");
  await expect(page).toHaveTitle("Budget Buddy");

  await page.getByRole("link", { name: "Budgets" }).press("Enter");
  await expect(page).toHaveTitle("Budgets · Budget Buddy");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await expect(page).toHaveTitle("Transactions · Budget Buddy");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog");
  await expect(palette.getByRole("combobox")).toBeFocused();
  await page.keyboard.type("recur");
  await expect(palette.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveTitle("Recurring · Budget Buddy");
  await expect(palette).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  await page.keyboard.press("?");
  await expect(
    page.getByRole("dialog", { name: "Keyboard shortcuts" }),
  ).toBeVisible();
  // Keys belong to the open dialog, not the page behind it.
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await expect(page).toHaveTitle("Recurring · Budget Buddy");
});

test("the phone menu by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/");
  await visit(
    page,
    button(page, "More"),
    page.getByRole("dialog", { name: "More" }),
    true,
  );
});

test("To Review is cleared with J, K and Enter, and can be undone", async ({
  page,
}) => {
  await open(page, sample);
  const rows = page.locator("[data-review]");
  await rows.first().focus();
  await page.keyboard.press("j");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("k");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(3);
  // Focus moves on to the next one.
  await expect(rows.nth(1)).toBeFocused();
  await page.getByRole("button", { name: "Undo" }).press("Enter");
  await expect(rows).toHaveCount(4);
});

test("a transfer question is only answered on purpose", async ({ page }) => {
  await open(page, sample);
  const rows = page.locator("[data-review]");
  const question = rows.first();
  await expect(question).toContainText("Transfer or spending?");
  await question.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  // Neither chose for us: give a wrong answer time to show before looking.
  await page.waitForTimeout(500);
  await expect(rows).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);

  await page.keyboard.press("s");
  await expect(rows).toHaveCount(3);
  await expect(page.getByText("Counted as spending")).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).press("Enter");
  await question.focus();
  await page.keyboard.press("o");
  await expect(page.getByText("Marked as a transfer")).toBeVisible();
});

test("G then a letter navigates even from a row that takes that letter", async ({
  page,
}) => {
  await open(page, sample);
  await page.locator("[data-review]").first().focus();
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(page).toHaveTitle("Settings · Budget Buddy");
  await expect(page.getByText("Counted as spending")).toHaveCount(0);
});

test("at 200% zoom the bottom bar never covers what is focused", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await open(page, "/budgets");
  await expect(page.getByRole("switch", { name: "Use budgets" })).toBeVisible();
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press("Tab");
    const covered = await page.evaluate(() => {
      const el = document.activeElement!;
      const bar = document.querySelector("nav.fixed")!;
      return el !== document.body &&
        !bar.contains(el) &&
        el.getBoundingClientRect().bottom > bar.getBoundingClientRect().top + 1
        ? el.outerHTML.slice(0, 140)
        : "";
    });
    expect(covered).toBe("");
  }
});
