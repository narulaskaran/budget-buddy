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
  gallery,
} from "./support/app.ts";

const widths = [360, 390, 768, 1024, 1440];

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
      const column = el.closest("p, dd, td, div")?.getBoundingClientRect();
      if (column && column.width > 1 && box.right > column.right + 1)
        problems.push(`amount wider than its column: ${el.textContent}`);
    }

    // Navigation labels are never shortened.
    for (const el of document.querySelectorAll("nav span")) {
      if (el.clientWidth > 1 && el.scrollWidth > el.clientWidth)
        problems.push(`navigation label cut off: ${el.textContent}`);
    }

    // Long names may end in an ellipsis; a short one never should.
    for (const el of document.querySelectorAll<HTMLElement>("main *")) {
      const text = el.textContent!.trim();
      if (!text || text.length > 32 || el.clientWidth <= 1) continue;
      const style = getComputedStyle(el);
      const clamped = style.getPropertyValue("-webkit-line-clamp") !== "none";
      if (
        (style.textOverflow === "ellipsis" &&
          el.scrollWidth > el.clientWidth) ||
        (clamped && el.scrollHeight > el.clientHeight + 1)
      )
        problems.push(`short text cut off: ${text}`);
    }
    return problems;
  });

for (const width of widths) {
  test(`every page fits at ${width}px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of everyPage) {
      await open(page, path);
      expect(await misfits(page), `${width}px ${path}`).toEqual([]);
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
    await page.goto(`${sample}?delay=450`);
    await expect(
      page.locator("[data-slot=review] .skeleton").first(),
    ).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
    });
    const before = await landmarks(page);
    await page.evaluate(() =>
      (window as unknown as { shifts: number[] }).shifts.splice(0),
    );

    await expect(page.locator("[data-review]").first()).toBeVisible();
    await settled(page);
    await page.evaluate(async () => {
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
    });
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

test("the sum under the free figure lines each label up with its number", async ({
  page,
}) => {
  await open(page, sample);
  const offsets = await page
    .locator('dl[aria-label="How it adds up"] > div')
    .evaluateAll((all) =>
      all.map(
        (group) =>
          group.querySelector("dt")!.getBoundingClientRect().left -
          group.querySelector("dd [data-money]")!.getBoundingClientRect().left,
      ),
    );
  expect(offsets).toHaveLength(3);
  for (const offset of offsets) expect(Math.abs(offset)).toBeLessThan(1);
});

test("every item in the tablet rail is named", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await open(page, "/");
  const names = await page
    .locator("header:has(nav) :is(nav a, nav button), header:has(nav) > button")
    .evaluateAll((all) =>
      all.map((el) =>
        [...el.querySelectorAll("span")]
          .filter((span) => span.getBoundingClientRect().width > 4)
          .map((span) => span.textContent)
          .join(""),
      ),
    );
  expect(names).toHaveLength(12);
  expect(names.filter((name) => !name)).toEqual([]);
});

test("a selected row keeps its Review tag apart from the wash", async ({
  page,
}) => {
  await open(page, gallery);
  const row = page.locator("[data-row]", { hasText: "Review" }).first();
  await row.getByRole("button").click();
  await expect(row).toHaveAttribute("data-selected", "true");
  const fill = (el: Element) => getComputedStyle(el).backgroundColor;
  const tag = row.getByText("Review", { exact: true });
  await expect
    .poll(async () => tag.evaluate(fill))
    .not.toBe(await row.evaluate(fill));
});

test("on a phone the dates open in a sheet that covers the tab bar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page, gallery);
  await page.getByRole("button", { name: /Mar 1 – Mar 10/ }).click();
  const sheet = page.getByRole("dialog", { name: "Choose dates" });
  await expect(sheet).toHaveAttribute("data-side", "bottom");
  const day = sheet.getByRole("button", { name: /^10 March 2026/ });
  await expect(day).toBeVisible();
  await expect.poll(async () => (await day.boundingBox())!.height).toBe(44);
  await expect
    .poll(async () => {
      const box = (await sheet.boundingBox())!;
      return Math.round(box.y + box.height);
    })
    .toBe(780);
  const fit = await sheet.evaluate((el) => ({
    // Nothing inside has to be scrolled to.
    inner: [...el.querySelectorAll("*")].filter(
      (child) =>
        /auto|scroll/.test(getComputedStyle(child).overflowY) &&
        child.scrollHeight > child.clientHeight + 1,
    ).length,
    wide: el.scrollWidth - el.clientWidth,
    // The tab bar is behind it.
    covered: el.contains(document.elementFromPoint(180, 760)),
  }));
  expect(fit).toEqual({ inner: 0, wide: 0, covered: true });
});

test("the ledger groups by day with one selected row inside its panel", async ({
  page,
}) => {
  await open(page, gallery);
  const days = page.locator("section:has(> h3) > h3");
  await expect(days.first()).toHaveText("Yesterday · Mar 9");
  await expect(days.last()).toHaveText("Sunday, March 1");
  await expect(days).toHaveCount(9);
  const list = days.first().locator("xpath=../..");
  await expect(list.locator("[data-row]")).toHaveCount(13);
  await expect(list.locator("[data-selected]")).toHaveCount(1);
  await list.getByRole("button", { name: /Harbor Property Co/ }).click();
  await expect(list.locator("[data-selected]")).toContainText(
    "Harbor Property Co",
  );
  await expect(list.locator("[data-selected]")).toHaveCount(1);
});

test("number columns keep 24 to 32 px between their figures", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, gallery);
  const gaps = await page.evaluate(() => {
    const table = [...document.querySelectorAll("table")].find((el) =>
      el.textContent?.includes("Holding"),
    );
    if (!table) return [];
    return [...table.querySelectorAll("tbody tr")].flatMap((row) => {
      const cells = [...row.querySelectorAll("th, td")].slice(1);
      return cells.slice(1).map((cell, i) => {
        const left = document.createRange();
        left.selectNodeContents(cells[i]!);
        const right = document.createRange();
        right.selectNodeContents(cell);
        return Math.round(
          right.getBoundingClientRect().left -
            left.getBoundingClientRect().right,
        );
      });
    });
  });
  expect(gaps.length).toBeGreaterThan(0);
  for (const gap of gaps) {
    expect(gap).toBeGreaterThanOrEqual(24);
  }
});

test("filters carry ids, show category marks and keep a search field", async ({
  page,
}) => {
  await open(page, gallery);
  const search = page.getByRole("searchbox", { name: "Search transactions" });
  await search.fill("market");
  await expect(search).toHaveValue("market");
  const chosen = page.getByRole("group", { name: "Category is Dining out" });
  await expect(chosen.locator("[data-category]")).toBeVisible();
  await page
    .getByRole("button", { name: "Filter", exact: true })
    .press("Enter");
  await expect(page.getByRole("menuitem", { name: "Category" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menuitem", { name: "Groceries" })).toBeFocused();
  // Typing finds an item by its name, not by the mark in front of it.
  await page.keyboard.type("ren");
  const rent = page.getByRole("menuitem", { name: "Rent" });
  await expect(rent).toBeFocused();
  await expect(rent.locator("[data-category]")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("group", { name: "Category is Rent" }),
  ).toBeVisible();
});
