import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import {
  everyPage,
  expect,
  gallery,
  open,
  sample,
  test,
  waitForTransitions,
} from "./support/app.ts";

/**
 * Every page must have no violation at all. With an overlay open the bar is the
 * required one, no serious or critical issue: popups portaled to <body> trip
 * axe's moderate "region" best practice.
 */
async function clean(page: Page, overlay = false) {
  // Let entrance transitions finish, or contrast is measured half faded.
  await waitForTransitions(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations
      .filter(
        (v) => !overlay || v.impact === "serious" || v.impact === "critical",
      )
      .map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes
          .slice(0, 4)
          .map((n) => `${n.target}: ${n.failureSummary}`),
      })),
  ).toEqual([]);
}

const simplePages = everyPage.filter((p) => p !== gallery && p !== sample);
const pageBatches = [
  simplePages.slice(0, Math.ceil(simplePages.length / 2)),
  simplePages.slice(Math.ceil(simplePages.length / 2)),
];

for (const scheme of ["light", "dark"] as const) {
  test.describe(`axe, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    for (const [index, batch] of pageBatches.entries()) {
      test(`screens batch ${index + 1}`, async ({ page }) => {
        for (const path of batch) {
          await open(page, path);
          await clean(page);
        }
      });
    }

    for (const path of [gallery, sample]) {
      test(path, async ({ page }) => {
        await open(page, path);
        await clean(page);
      });
    }

    test("phone width", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      for (const path of ["/", sample, gallery]) {
        await open(page, path);
        await clean(page);
      }
      await open(page, "/");
      await page.getByRole("button", { name: "More" }).click();
      await expect(page.getByRole("dialog", { name: "More" })).toBeVisible();
      await clean(page);
    });

    test("open overlays", async ({ page }) => {
      // GitHub's slowest machines need 55 seconds.
      test.setTimeout(process.env.GITHUB_ACTIONS ? 120_000 : 60_000);
      await open(page, gallery);
      for (const name of [
        "Open drawer",
        "Open dialog",
        "Disconnect…",
        "Row actions",
        "Popover",
        "Open command palette",
        "Filter",
      ]) {
        const trigger = page.getByRole("button", { name, exact: true });
        await trigger.click();
        await clean(page, true);
        await page.keyboard.press("Escape");
      }
      await page.getByRole("button", { name: /Mar 1 – Mar 10/ }).click();
      await expect(page.getByRole("grid")).toBeVisible();
      await clean(page, true);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Show toast" }).click();
      await expect(
        page.getByRole("button", { name: "Undo", exact: true }),
      ).toBeVisible();
      await clean(page, true);
      // Each toggle renames itself once pressed, so keep pressing the first.
      const toggles = page.getByRole("button", { name: "Show as table" });
      await expect(toggles).not.toHaveCount(0);
      while (await toggles.count()) await toggles.first().click();
      await clean(page, true);
    });
  });
}
