// Nothing overflows or gets cut off at any width, and data replacing skeletons
// moves nothing.
import type { Page } from "@playwright/test";
import {
  test,
  expect,
  open,
  settled,
  everyPage,
  sample,
} from "./support/app.ts";

const widths = [360, 390, 768, 1440];

/** Everything wrong with how the page fits its width. */
const misfits = (page: Page) =>
  page.evaluate(() => {
    const problems: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth)
      problems.push(
        `page scrolls sideways by ${root.scrollWidth - root.clientWidth}px`,
      );

    // No amount may be cut by the window or by a box that hides its overflow.
    for (const el of document.querySelectorAll("[data-money]")) {
      const box = el.getBoundingClientRect();
      if (box.width === 0) continue;
      let left = 0;
      let right = root.clientWidth;
      for (let up = el.parentElement; up; up = up.parentElement) {
        const { overflowX } = getComputedStyle(up);
        if (overflowX === "visible") continue;
        // A region that scrolls may hold more than it shows.
        if (overflowX === "auto" || overflowX === "scroll") break;
        const clip = up.getBoundingClientRect();
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
      }
      if (box.left < left - 1 || box.right > right + 1)
        problems.push(`amount cut off: ${el.textContent}`);
    }

    // Navigation labels are never shortened.
    for (const el of document.querySelectorAll("nav span")) {
      if (el.clientWidth > 1 && el.scrollWidth > el.clientWidth)
        problems.push(`navigation label cut off: ${el.textContent}`);
    }
    return problems;
  });

for (const width of widths) {
  test.describe(`${width}px wide`, () => {
    test.use({ viewport: { width, height: 900 } });

    for (const path of everyPage) {
      test(`${path} fits`, async ({ page }) => {
        await open(page, path);
        expect(await misfits(page)).toEqual([]);
      });
    }
  });
}

/** Where the fixed points of the sample Overview are. */
const landmarks = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main h1, main h2, [data-slot]")].map(
      (el) => {
        const box = el.getBoundingClientRect();
        return {
          at: el.getAttribute("data-slot") ?? el.textContent,
          top: Math.round(box.top + scrollY),
          height: Math.round(box.height),
        };
      },
    ),
  );

for (const width of widths) {
  test(`no layout shift when data arrives at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      const shifts: number[] = [];
      Object.assign(window, { shifts });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          shifts.push((entry as PerformanceEntry & { value: number }).value);
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto(`${sample}?delay=1500`);
    await expect(
      page.locator("[data-slot=review] .skeleton").first(),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // Let the fonts and the first layout settle before taking the measure.
    await page.waitForTimeout(400);
    const before = await landmarks(page);
    await page.evaluate(() =>
      (window as unknown as { shifts: number[] }).shifts.splice(0),
    );

    await expect(page.locator("[data-review]").first()).toBeVisible();
    await settled(page);
    await page.waitForTimeout(400);
    const after = await landmarks(page);

    const moved = before.flatMap((was, i) => {
      const is = after[i]!;
      return Math.abs(was.top - is.top) > 2 ||
        Math.abs(was.height - is.height) > 2
        ? [
            `${was.at}: top ${was.top}→${is.top}, height ${was.height}→${is.height}`,
          ]
        : [];
    });
    expect(after.length).toBe(before.length);
    expect(moved).toEqual([]);
    const score = await page.evaluate(() =>
      (window as unknown as { shifts: number[] }).shifts.reduce(
        (a, b) => a + b,
        0,
      ),
    );
    expect(score).toBeLessThan(0.01);
  });
}
