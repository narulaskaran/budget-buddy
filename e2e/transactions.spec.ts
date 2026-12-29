// The Transactions screen on the demo household, against the API's own answers.
import { AxeBuilder } from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import { formatMoney } from "../apps/web/src/lib/money.ts";
import { test, expect } from "./support/app.ts";

interface Row {
  id: string;
  merchant: string;
  amountCents: number;
  categoryId: string | null;
  type: string | null;
  excluded: boolean;
  reviewed: boolean;
  needsReview: boolean;
  notes: string | null;
  tags: { name: string }[];
}

async function get<T>(api: APIRequestContext, url: string): Promise<T> {
  const response = await api.get(url);
  expect(response.ok(), url).toBe(true);
  return response.json() as Promise<T>;
}

const listed = async (api: APIRequestContext, base: string, query = "") =>
  (
    await get<{ items: Row[] }>(
      api,
      `${base}/api/v1/transactions?limit=100&${query}`,
    )
  ).items;

const one = (api: APIRequestContext, base: string, id: string) =>
  get<Row>(api, `${base}/api/v1/transactions/${id}`);

/** The count and net above the list are what the server says for `query`. */
async function sameTotals(
  page: Page,
  api: APIRequestContext,
  base: string,
  query = "",
) {
  const totals = await get<{ count: number; netCents: number }>(
    api,
    `${base}/api/v1/transactions/totals?${query}`,
  );
  const shown = page.locator("[data-totals]");
  await expect(shown).toContainText(
    `${totals.count.toLocaleString("en-US")} ${query ? "match" : "transactions"}`,
  );
  await expect(shown.locator("[data-money] [aria-hidden]")).toHaveText(
    formatMoney(totals.netCents, "balance"),
  );
}

/** Every row drawn shows the amount the server has for it, in its order. */
async function sameRows(
  page: Page,
  api: APIRequestContext,
  base: string,
  query = "",
) {
  const rows = await listed(api, base, query);
  await expect(page.locator(`[data-txn="${rows[0]!.id}"]`)).toBeVisible();
  const drawn = await page
    .locator("main [data-txn]")
    .evaluateAll((all) =>
      all.map((el) => [
        el.getAttribute("data-txn")!,
        el.querySelector("[data-money] [aria-hidden]")!.textContent,
      ]),
    );
  expect(drawn.length).toBeGreaterThan(0);
  expect(drawn).toEqual(
    rows
      .slice(0, drawn.length)
      .map((row) => [row.id, formatMoney(row.amountCents, "flow")]),
  );
}

async function reviewCount(api: APIRequestContext, base: string) {
  const totals = await get<{ count: number }>(
    api,
    `${base}/api/v1/transactions/totals?needsReview=1`,
  );
  return totals.count;
}

test("every figure is the API's, filtered or not, and only rows in view are drawn", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.goto(url + "/transactions");
  await sameRows(page, request, url);
  await sameTotals(page, request, url);
  await expect(
    page.getByRole("button", {
      name: `To review · ${await reviewCount(request, url)}`,
    }),
  ).toBeVisible();
  expect(await page.locator("main [data-txn]").count()).toBeLessThan(60);

  // Further down than the first page holds, more has been read and matches.
  const second = await get<{ nextCursor: string }>(
    request,
    `${url}/api/v1/transactions?limit=100`,
  );
  const later = await listed(
    request,
    url,
    `cursor=${encodeURIComponent(second.nextCursor)}`,
  );
  await expect(async () => {
    // Less than a screenful of drawn rows, so that none is jumped over.
    await page.mouse.wheel(0, 900);
    await expect(page.locator(`[data-txn="${later[30]!.id}"]`)).toBeAttached({
      timeout: 200,
    });
  }).toPass({ timeout: 30_000 });
  expect(await page.locator("main [data-txn]").count()).toBeLessThan(60);

  await page.evaluate(() => scrollTo(0, 0));
  const searches: string[] = [];
  page.on("request", (sent) => {
    const asked = new URL(sent.url());
    if (asked.pathname === "/api/v1/transactions")
      searches.push(asked.searchParams.get("search") ?? "");
  });
  await page.getByRole("searchbox").pressSequentially("coffee", { delay: 40 });
  await expect(page).toHaveURL(/search=coffee/);
  await sameTotals(page, request, url, "search=coffee");
  await sameRows(page, request, url, "search=coffee");
  // One question, asked when the typing paused.
  expect(searches).toEqual(["coffee"]);
});

test("an account's link from elsewhere opens its ledger", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const { items } = await get<{ items: { id: string; name: string }[] }>(
    request,
    `${url}/api/v1/accounts`,
  );
  const account = items.find((a) => a.name === "Everyday checking")!;
  await page.goto(`${url}/transactions?accounts=${account.id}`);
  await expect(
    page.getByRole("group", { name: `Account is ${account.name}` }),
  ).toBeVisible();
  await sameTotals(page, request, url, `accounts=${account.id}`);
  await sameRows(page, request, url, `accounts=${account.id}`);
});

test("a category wears its own colour", async ({ demo, page, request }) => {
  const url = await demo();
  const { items } = await get<{
    items: { categories: { id: string; name: string }[] }[];
  }>(request, `${url}/api/v1/category-groups?limit=100`);
  const coffee = items
    .flatMap((g) => g.categories)
    .find((c) => c.name === "Coffee")!;
  const mark = page.locator("main [data-txn] [data-category]").first();
  const worn = async (colour: string) => {
    await request.patch(`${url}/api/v1/categories/${coffee.id}`, {
      data: { colour },
      headers: { origin: url },
    });
    await page.goto(`${url}/transactions?categories=${coffee.id}`);
    return mark.getAttribute("style");
  };
  expect(await worn("#c23933")).toContain("--chart-8");
  expect(await worn("#517d15")).toContain("--chart-6");
});

test("filters are added, negated, edited and removed, and survive a reload and going back", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.goto(url + "/transactions");
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("menuitem", { name: "Category" }).click();
  await page.getByRole("menuitem", { name: "Coffee" }).click();
  const chip = page.getByRole("group", { name: /^Category is/ });
  await chip.getByRole("button", { name: /switch to is not/ }).click();
  await expect(page).toHaveURL(/not\.categories=/);
  // Edit the value in place.
  await chip.getByRole("button", { name: "Coffee", exact: true }).click();
  await page
    .getByRole("menu", { name: "Coffee" })
    .getByRole("menuitem", { name: "Groceries" })
    .click();
  await expect(
    page.getByRole("group", { name: "Category is not Groceries" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("menuitem", { name: "Amount" }).click();
  await page.getByRole("menuitem", { name: "Other amount…" }).click();
  await page.getByLabel("At least").fill("12.50");
  await page.getByRole("button", { name: "Apply filter" }).click();
  await expect(
    page.getByRole("group", { name: "Amount is spent $12.50 or more" }),
  ).toBeVisible();

  const query = new URL(page.url()).search.slice(1);
  expect(query).toContain("maxAmount=-1250");
  await sameTotals(page, request, url, query);
  await page.reload();
  await expect(
    page.getByRole("group", { name: "Category is not Groceries" }),
  ).toBeVisible();
  await sameTotals(page, request, url, query);
  await sameRows(page, request, url, query);

  // Far down the list, open a row and come back: same place, same row focused.
  await page.mouse.wheel(0, 3000);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(2000);
  await page.waitForTimeout(300);
  await page.locator("main [data-txn] button:not([data-file])").nth(12).focus();
  const id = await page.evaluate(
    () =>
      document.activeElement!.closest<HTMLElement>("[data-txn]")!.dataset.txn,
  );
  const where = await page.evaluate(() => scrollY);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/transactions/${id}\\?`));
  const detail = page.locator(".drawer-popup");
  await expect(detail).toBeVisible();
  await page.goBack();
  await expect(detail).toBeHidden();
  await expect(page.locator(`[data-txn="${id}"] button`).first()).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(where);

  // And from another screen.
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Budgets" })
    .click();
  await expect(page.getByRole("heading", { name: "Budgets" })).toBeVisible();
  await page.goBack();
  await expect(page.locator(`[data-txn="${id}"] button`).first()).toBeFocused();
  expect(Math.abs((await page.evaluate(() => scrollY)) - where)).toBeLessThan(
    2,
  );

  await page.evaluate(() => scrollTo(0, 0));
  await page.getByRole("button", { name: /^Remove filter: Amount/ }).click();
  await page.getByRole("button", { name: /^Remove filter: Category/ }).click();
  await expect(page).toHaveURL(/\/transactions$/);
  await sameTotals(page, request, url);
});

test("the review pile is cleared by keyboard alone", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const queue = await listed(request, url, "needsReview=1");
  expect(queue.length).toBeGreaterThanOrEqual(4);
  await page.goto(url + "/transactions?review=1");
  const bar = page.locator("[data-review-bar]");
  await expect(bar).toBeFocused();
  const left = (n: number) =>
    expect(bar.getByText(`${n} left`, { exact: true })).toBeVisible();
  await left(queue.length);
  const current = () => page.locator("main [data-selected]");
  const at = (i: number) =>
    expect(current()).toHaveAttribute("data-txn", queue[i]!.id);

  await at(0);
  await page.keyboard.press("j");
  await at(1);
  await page.keyboard.press("k");
  await at(0);

  // A note and two new tags stay with the row, which still waits.
  await page.keyboard.press("n");
  await expect(page.getByRole("textbox", { name: "Note" })).toBeFocused();
  await page.keyboard.type("march share");
  await page.keyboard.press("Enter");
  await page.keyboard.press("t");
  await expect(page.getByLabel("Tag name")).toBeFocused();
  await page.keyboard.type("household");
  await page.keyboard.press("Enter");
  await page.keyboard.press("t");
  await expect(page.getByLabel("Tag name")).toBeFocused();
  await page.keyboard.type("shared");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => {
      const row = await one(request, url, queue[0]!.id);
      return [row.notes, row.tags.map((t) => t.name)];
    })
    .toEqual(["march share", ["household", "shared"]]);

  // Open and come back: focus returns to the review bar, so Enter does not reopen it.
  await page.keyboard.press("d");
  await expect(page).toHaveURL(new RegExp(`/transactions/${queue[0]!.id}`));
  const detail = page.getByRole("dialog", { name: queue[0]!.merchant });
  await expect(detail).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await expect(bar).toBeFocused();

  // Enter has nothing to accept on a question (and does not reopen detail); S answers it, Z takes it back.
  await page.keyboard.press("Enter");
  await expect(detail).toBeHidden();
  await page.keyboard.press("s");
  await left(queue.length - 1);
  await expect
    .poll(async () => (await one(request, url, queue[0]!.id)).type)
    .toBe("regular");
  await page.keyboard.press("z");
  await left(queue.length);
  await at(0);
  await expect
    .poll(async () => (await one(request, url, queue[0]!.id)).type)
    .toBe("transfer");

  await page.keyboard.press("o");
  await left(queue.length - 1);
  await at(1);

  // A category by a few letters.
  await page.keyboard.press("c");
  await expect(page.getByLabel("Find category")).toBeFocused();
  await page.keyboard.type("groc");
  await page.keyboard.press("Enter");
  await left(queue.length - 2);
  const groceries = async () =>
    (await one(request, url, queue[1]!.id)).categoryId;
  await expect.poll(groceries).not.toBe(queue[1]!.categoryId);

  // The help sheet names every key.
  await page.keyboard.press("h");
  const help = page.getByRole("dialog", { name: "Keyboard help" });
  await expect(help.locator("dt")).toHaveCount(14);
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();

  // Exclude is in the More menu for a question; X works from the keys.
  await at(2);
  await page.keyboard.press("x");
  await left(queue.length - 3);
  await expect
    .poll(async () => (await one(request, url, queue[2]!.id)).excluded)
    .toBe(true);

  for (let n = queue.length - 3; n > 0; n--) {
    await page.keyboard.press("s");
    await left(n - 1).catch(async (error) => {
      if (n > 1) throw error;
    });
  }
  await expect(
    page.getByRole("heading", { name: "All caught up" }),
  ).toBeVisible();
  await expect.poll(() => reviewCount(request, url)).toBe(0);
});

test("a row is marked reviewed where it stands, and the next one is ready", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const queue = await listed(request, url, "needsReview=1");
  const button = (id: string) =>
    page
      .locator(`main [data-txn="${id}"]`)
      .getByRole("button", { name: /^Mark reviewed/ });
  await page.goto(url + "/transactions?review=1");
  const bar = page.locator("[data-review-bar]");

  // The second and third, leaving the first where it was.
  await button(queue[1]!.id).click();
  await expect(bar).toContainText(`${queue.length - 1} left`);
  await expect(page).toHaveURL(url + "/transactions?review=1");
  await expect(button(queue[2]!.id)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bar).toContainText(`${queue.length - 2} left`);
  await expect(page.locator("main [data-selected]")).toHaveAttribute(
    "data-txn",
    queue[0]!.id,
  );
  await expect
    .poll(async () => {
      const row = await one(request, url, queue[1]!.id);
      return [row.reviewed, row.type];
    })
    .toEqual([true, queue[1]!.type]);
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(bar).toContainText(`${queue.length - 1} left`);

  // In the full list only waiting rows have it, and amounts stay in a column.
  await page.goto(url + "/transactions?search=");
  await expect(page.locator("main [data-txn]").first()).toBeVisible();
  const rights = await page
    .locator("main [data-txn] [data-money]")
    .evaluateAll((all) =>
      all.map((el) => Math.round(el.getBoundingClientRect().right)),
    );
  expect(new Set(rights).size).toBe(1);
});

test("the question being asked stays put when rows around it go", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const [first, second, third, fourth] = await listed(
    request,
    url,
    "needsReview=1",
  );
  const button = (id: string) =>
    page
      .locator(`main [data-txn="${id}"]`)
      .getByRole("button", { name: /^Mark reviewed/ });
  await page.goto(url + "/transactions?review=1");
  await expect(page.locator("[data-review-bar]")).toBeFocused();
  await expect(button(fourth!.id)).toBeVisible();
  await page.keyboard.press("j");
  const asked = page.locator("main [data-selected]");
  await expect(asked).toHaveAttribute("data-txn", second!.id);

  // The one above is answered somewhere else, and the list hears of it late.
  const elsewhere = await request.patch(
    `${url}/api/v1/transactions/${first!.id}`,
    { headers: { origin: url }, data: { reviewed: true } },
  );
  expect(elsewhere.ok()).toBe(true);
  await button(third!.id).click();
  await expect(button(first!.id)).toHaveCount(0);
  await expect(button(fourth!.id)).toBeVisible();
  await expect(asked).toHaveAttribute("data-txn", second!.id);
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 360, height: 780 },
    hasTouch: true,
    isMobile: true,
  });

  test("large buttons review, undo and select", async ({
    demo,
    page,
    request,
  }) => {
    const url = await demo();
    const total = await reviewCount(request, url);
    await page.goto(url + "/transactions");
    await sameTotals(page, request, url);
    await sameRows(page, request, url);
    await page.getByRole("button", { name: `To review · ${total}` }).tap();
    const bar = page.locator("[data-review-bar]");
    for (const button of await bar.getByRole("button").all())
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await bar.getByRole("button", { name: /Spending|Someone else/ }).tap();
    await expect(bar).toContainText(`${total - 1} left`);
    await bar.getByRole("button", { name: "Undo" }).tap();
    await expect(bar).toContainText(`${total} left`);
    await expect.poll(() => reviewCount(request, url)).toBe(total);
    const inPlace = page
      .getByRole("button", { name: /^Mark reviewed: / })
      .first();
    expect((await inPlace.boundingBox())!.width).toBeGreaterThanOrEqual(44);
    await inPlace.tap();
    await expect(bar).toContainText(`${total - 1} left`);
    await bar.getByRole("button", { name: "Undo" }).tap();
    await expect(bar).toContainText(`${total} left`);

    // Select all that match; the bar says how many and undoes as one step.
    await page.getByRole("button", { name: "Select", exact: true }).tap();
    await page.getByRole("button", { name: `All ${total} matches` }).tap();
    await page
      .locator("[data-selection-bar]")
      .getByRole("button", { name: "Exclude" })
      .tap();
    const sheet = page.getByRole("dialog", { name: "Exclude" });
    await expect(sheet).toContainText(
      `${total} transactions will be left out of spending totals`,
    );
    await sheet.getByRole("button", { name: `Apply to ${total}` }).tap();
    await expect(
      page.getByRole("heading", { name: "All caught up" }),
    ).toBeVisible();
    await expect.poll(() => reviewCount(request, url)).toBe(0);
    await page.getByRole("button", { name: "Undo", exact: true }).first().tap();
    await expect.poll(() => reviewCount(request, url)).toBe(total);
    await expect(bar).toContainText(`${total} left`);
  });
});

test("bulk over 100 rows updates page two and undoes as one step", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const totals = await get<{ count: number }>(
    request,
    `${url}/api/v1/transactions/totals`,
  );
  expect(totals.count).toBeGreaterThan(100);
  const firstPage = await get<{ nextCursor: string }>(
    request,
    `${url}/api/v1/transactions?limit=100`,
  );
  const pageTwo = await listed(
    request,
    url,
    `cursor=${encodeURIComponent(firstPage.nextCursor)}`,
  );
  const target = pageTwo[10]!;
  expect(target.excluded).toBe(false);

  await page.goto(url + "/transactions");
  await expect(page.locator("[data-totals]")).toContainText(
    `${totals.count.toLocaleString("en-US")} transactions`,
  );
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page
    .getByRole("button", {
      name: `All ${totals.count.toLocaleString("en-US")} matches`,
    })
    .click();
  await page
    .locator("[data-selection-bar]")
    .getByRole("button", { name: "Exclude" })
    .click();
  await page
    .getByRole("dialog", { name: "Exclude" })
    .getByRole("button", {
      name: `Apply to ${totals.count.toLocaleString("en-US")}`,
    })
    .click();
  await expect
    .poll(async () => (await one(request, url, target.id)).excluded)
    .toBe(true);

  const targetRow = page.locator(`[data-txn="${target.id}"]`);
  await expect(async () => {
    await page.mouse.wheel(0, 2000);
    await expect(targetRow).toBeVisible({ timeout: 250 });
  }).toPass({ timeout: 30_000 });
  await expect(targetRow).toContainText("Excluded");

  await page.keyboard.press("z");
  await expect
    .poll(async () => (await one(request, url, target.id)).excluded)
    .toBe(false);
  await expect(targetRow).not.toContainText("Excluded");
  await sameTotals(page, request, url);
});

test("d, Escape, Enter accepts a non-question row in review", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  // Split a refunded purchase so its refund enters To Review as a non-question row.
  const regularInflows = await get<{
    items: { id: string; merchant: string; typeReason: string | null }[];
  }>(request, `${url}/api/v1/transactions?minAmount=1&types=regular&limit=50`);
  const refundItem = regularInflows.items.find(
    (item) => item.typeReason === "refund",
  )!;
  const refundDetail = await get<{ id: string; refundOf: string }>(
    request,
    `${url}/api/v1/transactions/${refundItem.id}`,
  );
  const purchase = await get<{
    id: string;
    amountCents: number;
    categoryId: string | null;
  }>(request, `${url}/api/v1/transactions/${refundDetail.refundOf}`);
  const firstHalf = Math.trunc(purchase.amountCents / 2);
  const splitRes = await request.put(
    `${url}/api/v1/transactions/${purchase.id}/splits`,
    {
      headers: { origin: url },
      data: {
        parts: [
          { categoryId: purchase.categoryId, amountCents: firstHalf },
          {
            categoryId: purchase.categoryId,
            amountCents: purchase.amountCents - firstHalf,
          },
        ],
      },
    },
  );
  expect(splitRes.ok()).toBe(true);

  const reviewItems = await listed(request, url, "needsReview=1");
  const idx = reviewItems.findIndex((item) => item.id === refundItem.id);
  expect(idx).toBeGreaterThanOrEqual(0);

  await page.goto(url + "/transactions?review=1");
  const bar = page.locator("[data-review-bar]");
  await expect(bar).toBeFocused();
  for (let i = 0; i < idx; i++) await page.keyboard.press("j");
  await expect(page.locator("main [data-selected]")).toHaveAttribute(
    "data-txn",
    refundItem.id,
  );

  await page.keyboard.press("d");
  const detail = page.getByRole("dialog", { name: refundItem.merchant });
  await expect(detail).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await expect(bar).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(detail).toBeHidden();
  await expect
    .poll(async () => (await one(request, url, refundItem.id)).reviewed)
    .toBe(true);
});

test("a change the server refuses goes back, with a message", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const queue = await listed(request, url, "needsReview=1");
  await page.goto(url + "/transactions?review=1");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/v1/transactions/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await held;
    await route.fulfill({
      status: 400,
      json: { error: { code: "validation_error", message: "Not today." } },
    });
  });
  const row = page.locator(`[data-txn="${queue[0]!.id}"]`);
  await expect(row).toBeVisible();
  await page.keyboard.press("x");
  // Gone at once, before the server has answered.
  await expect(row).toBeHidden();
  release();
  await expect(page.getByText("Couldn’t save that change")).toBeVisible();
  await expect(page.getByText("Not today. It was put back.")).toBeVisible();
  await expect(row).toBeVisible();
  await expect(
    page.locator("[data-review-bar]").getByText(`${queue.length} left`),
  ).toBeVisible();
  expect((await one(request, url, queue[0]!.id)).excluded).toBe(false);
});

for (const [width, scheme] of [
  [360, "dark"],
  [1440, "light"],
] as const)
  test(`with data at ${width}px: nothing jumps, spills or fails axe`, async ({
    demo,
    page,
  }) => {
    const url = await demo();
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await page.addInitScript(() => {
      const shifts: number[] = [];
      Object.assign(window, { shifts });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          shifts.push((entry as PerformanceEntry & { value: number }).value);
      }).observe({ type: "layout-shift", buffered: true });
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/v1/transactions?*", async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(url + "/transactions");
    await expect(page.getByRole("status", { name: "Loading" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    release();
    await expect(page.locator("main [data-txn]").first()).toBeVisible();
    await page.waitForTimeout(300);
    const shifted = await page.evaluate(() =>
      (window as unknown as { shifts: number[] }).shifts.reduce(
        (a, b) => a + b,
        0,
      ),
    );
    expect(shifted).toBeLessThan(0.02);
    const clean = async () => {
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(
        violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      ).toEqual([]);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBe(0);
    };
    await clean();
    await page.getByRole("button", { name: /To review/ }).click();
    await expect(page.locator("[data-review-bar]")).toBeVisible();
    await clean();
  });

test("ledger labels align on desktop and status leaves room for the account on phones", async ({
  demo,
  page,
}) => {
  const url = await demo();
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto(url + "/transactions");
  const labels = page.locator("[data-ledger-headings]");
  await expect(labels.locator("span")).toHaveText([
    "Merchant",
    "Category",
    "Account",
    "Status",
    "Amount",
  ]);
  const carrier = page
    .locator("[data-txn]")
    .filter({ hasText: "Phone Carrier" })
    .first();
  const money = carrier.locator("[data-money]");
  await expect(money).toBeVisible();
  const right = (el: Element) => el.getBoundingClientRect().right;
  expect(await labels.getByText("Amount").evaluate(right)).toBeCloseTo(
    await money.evaluate(right),
    0,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(labels).toBeHidden();
  await expect(carrier.getByText("Recurring")).toBeVisible();
  await expect(
    carrier.getByText("Everyday checking", { exact: false }),
  ).toBeVisible();
  expect(
    await carrier.evaluate((el) => el.getBoundingClientRect().height),
  ).toBeLessThan(70);
});
