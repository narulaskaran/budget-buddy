// Asking for less motion is honoured everywhere, charts included.
import type { Page } from "@playwright/test";
import { test, expect, open, gallery } from "./support/app.ts";

/** Elements that still move over time, plus running animations. */
const moving = (page: Page) =>
  page.evaluate(() => {
    const seconds = (list: string) =>
      Math.max(...list.split(",").map((s) => parseFloat(s)));
    const transitions = [...document.querySelectorAll("*")].filter(
      (el) => seconds(getComputedStyle(el).transitionDuration) > 0.001,
    ).length;
    const animations = document
      .getAnimations()
      .filter(
        (a) => Number(a.effect?.getComputedTiming().activeDuration ?? 0) > 1,
      ).length;
    return { transitions, animations };
  });

const charts = (page: Page) =>
  page
    .locator("[data-chart=ready]")
    .evaluateAll((all) =>
      all.map((el) => (el as HTMLElement).dataset.animation),
    );

for (const preference of ["reduce", "no-preference"] as const) {
  test(`motion with ${preference}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: preference });
    await open(page, gallery);
    await page.getByRole("button", { name: "Open drawer" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();

    const found = await moving(page);
    const drawn = await charts(page);
    expect(drawn.length).toBeGreaterThan(3);
    // The second case proves the first one can see movement at all.
    if (preference === "reduce") {
      expect(found).toEqual({ transitions: 0, animations: 0 });
      expect(new Set(drawn)).toEqual(new Set(["false"]));
    } else {
      expect(found.transitions).toBeGreaterThan(0);
      expect(found.animations).toBeGreaterThan(0);
      expect(new Set(drawn)).toEqual(new Set(["true"]));
    }
  });
}
