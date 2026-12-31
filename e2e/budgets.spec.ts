// The Budgets screen on the demo household, held against the API's figures.
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./support/app.ts";

const MONTH = "2026-03";

async function figures(request: APIRequestContext, url: string, month = MONTH) {
  const get = async (path: string) =>
    (await request.get(url + "/api/v1" + path)).json();
  const budgets = await get(`/budgets?month=${month}`);
  const summary = await get(`/months/${month}`);
  const groups = (await get("/category-groups?limit=100")).items as {
    id: string;
    name: string;
    categories: { id: string; name: string }[];
  }[];
  const categories = groups.flatMap((g) => g.categories);
  const id = (name: string) => categories.find((c) => c.name === name)!.id;
  const item = (name: string) =>
    budgets.items.find(
      (i: { categoryId: string }) => i.categoryId === id(name),
    )!;
  return { budgets, summary, groups, id, item };
}

/** The amounts shown in a part of the page, in cents, in reading order. */
const amounts = (part: Locator) =>
  part
    .locator("[data-money]")
    .allTextContents()
    .then((all) =>
      all.map((text) => {
        const [, minus, whole = "", cents = "00"] = text.match(
          /(−)?\$([\d,]+)(?:\.(\d\d))?/,
        )!;
        return (minus ? -1 : 1) * Number(whole.replaceAll(",", "") + cents);
      }),
    );

/** Every amount in the month's sum, top to bottom. */
const sumOf = (s: {
  netSpendCents: number;
  recurringExpectedCents: number;
  expectedBackCents: number;
  budgetCents: number;
  freeToSpendCents: number;
  categories: { rolloverInCents: number }[];
}) => {
  const rolled = s.categories.reduce((sum, c) => sum + c.rolloverInCents, 0);
  const toCome = s.recurringExpectedCents + s.expectedBackCents;
  const some = (...cents: number[]) => cents.filter((c) => c !== 0);
  return [
    s.netSpendCents,
    ...some(toCome, s.expectedBackCents),
    ...(toCome || s.expectedBackCents
      ? [s.netSpendCents + toCome - s.expectedBackCents]
      : []),
    s.budgetCents - rolled,
    Math.abs(rolled),
    Math.abs(s.freeToSpendCents),
  ];
};

const line = (page: Page, id: string) => page.locator(`[data-line="${id}"]`);

const drawer = (page: Page) => page.getByRole("dialog");

async function edit(
  page: Page,
  id: string,
  amount: string,
  scope: "This month only" | "From now on",
) {
  await line(page, id).click();
  await drawer(page).getByLabel("Monthly budget").fill(amount);
  await drawer(page).getByRole("button", { name: scope }).click();
}

const undo = (page: Page, title: string) =>
  page
    .locator(".toast", { hasText: title })
    .getByRole("button", { name: "Undo" })
    .click();

test.use({ viewport: { width: 1440, height: 900 } });

test("every figure on the screen is the API's", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const api = await figures(request, url);
  await page.goto(url + "/budgets");
  await expect(page.locator("[data-budget]").first()).toBeVisible();

  const { summary } = api;
  const hero = page.locator('dl[aria-label="How it adds up"]');
  expect(await amounts(hero.locator(".."))).toEqual([
    Math.abs(summary.freeToSpendCents),
    ...sumOf(summary),
  ]);
  // Bills still open must make the net differ from what has been spent.
  expect(summary.recurringExpectedCents).not.toBe(0);

  const budgeted = api.budgets.items.filter(
    (i: { budgeted: boolean }) => i.budgeted,
  );
  expect(await page.locator("[data-line]").count()).toBe(budgeted.length);
  for (const item of budgeted) {
    const shown = line(page, item.categoryId);
    expect(await amounts(shown)).toEqual([
      item.netSpendCents,
      item.effectiveCents,
    ]);
    const left = await shown.getByRole("meter").getAttribute("aria-valuetext");
    const words = `$${(Math.abs(item.leftCents) / 100).toLocaleString("en-US", { minimumFractionDigits: item.leftCents % 100 ? 2 : 0 })}`;
    expect(left).toContain(
      item.leftCents < 0
        ? `ver by ${words}`
        : item.leftCents
          ? `${words} left`
          : item.expectedCents > 0
            ? "All spoken for"
            : "All used",
    );
    if (item.expectedCents)
      expect(left).toContain(
        item.expectedCents > 0 ? "still to come" : "expected back",
      );
  }
  for (const group of api.budgets.groups) {
    const shown = page.locator(`[data-group="${group.groupId}"]`);
    if (await shown.count())
      expect(await amounts(shown)).toEqual([
        group.budgetedSpentCents,
        group.limitCents,
      ]);
  }
  for (const item of api.budgets.items.filter(
    (i: { budgeted: boolean; netSpendCents: number }) =>
      !i.budgeted && i.netSpendCents,
  ))
    expect(
      await amounts(page.locator(`[data-unbudgeted="${item.categoryId}"]`)),
    ).toEqual([item.netSpendCents]);

  // Another month, from the address, with that month's figures.
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page).toHaveURL(/month=2026-02/);
  await expect(page.getByText("Left over in February")).toBeVisible();
  const past = await figures(request, url, "2026-02");
  await expect
    .poll(() =>
      amounts(page.locator('dl[aria-label="How it adds up"]').locator("..")),
    )
    .toContain(past.summary.netSpendCents);
});

test("a budget shows where its money went, and the list narrows to what needs a look", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const api = await figures(request, url);
  const id = api.id("Restaurants");
  await page.goto(url + "/budgets");
  await expect(
    page.getByRole("region", { name: /Needs a look/ }),
  ).toContainText("Restaurants");
  // Rent is paid in full on the 1st: that is a bill, not a pace.
  await expect(line(page, api.id("Rent"))).not.toContainText("running ahead");
  await page.getByRole("button", { name: /^Needs a look/ }).click();
  await expect(line(page, id)).toContainText("Over by");
  await expect(line(page, api.id("Rent"))).toHaveCount(0);

  await page.getByRole("button", { name: "All budgets" }).click();
  const coffee = api.id("Coffee");
  await line(page, coffee).click();
  const query = `categories=${coffee}&from=2026-03-01&to=2026-03-31&date=budget`;
  const { items } = await (
    await request.get(`${url}/api/v1/transactions?${query}&limit=5`)
  ).json();
  const { count } = await (
    await request.get(`${url}/api/v1/transactions/totals?${query}`)
  ).json();
  const spent = drawer(page).locator("[data-spent]");
  await expect(spent).toHaveCount(items.length);
  expect(await amounts(spent)).toEqual(
    items.map((i: { amountCents: number }) => Math.abs(i.amountCents)),
  );
  expect(count).toBeGreaterThan(items.length);
  await drawer(page)
    .getByRole("link", { name: `See all ${count} in March` })
    .click();
  await expect(page.locator("[data-totals]")).toContainText(`${count} matches`);
});

test("a budget changes for this month only or from now on, with Undo", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const before = await figures(request, url);
  const id = before.id("Groceries");
  const next = async () =>
    (await figures(request, url, "2026-04")).item("Groceries").budgetCents;
  const april = await next();
  await page.goto(url + "/budgets");

  await edit(page, id, "500", "This month only");
  await expect(drawer(page).locator("[data-scope-hint]")).toContainText(
    "Only March changes",
  );
  await drawer(page).getByRole("button", { name: "Save budget" }).click();
  await expect.poll(() => amounts(line(page, id))).toContain(50000);
  await expect
    .poll(async () => (await figures(request, url)).item("Groceries").source)
    .toBe("this-month");
  expect(await next()).toBe(april);
  await undo(page, "Groceries saved");
  await expect
    .poll(() => amounts(line(page, id)))
    .toContain(before.item("Groceries").effectiveCents);

  await edit(page, id, "450.50", "From now on");
  await expect(drawer(page).locator("[data-scope-hint]")).toContainText(
    "every month after",
  );
  await drawer(page).getByRole("button", { name: "Save budget" }).click();
  await expect.poll(next).toBe(45050);
  await expect.poll(() => amounts(line(page, id))).toContain(45050);
  const after = await figures(request, url);
  await expect
    .poll(() =>
      amounts(page.locator('dl[aria-label="How it adds up"]').locator("..")),
    )
    .toContain(Math.abs(after.summary.freeToSpendCents));

  // A refused change goes back and says so.
  await page.route("**/api/v1/budgets/*", (route) =>
    route.fulfill({
      status: 400,
      json: { error: { code: "validation_error", message: "Not today." } },
    }),
  );
  await edit(page, id, "1", "This month only");
  await drawer(page).getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByText("Not today.")).toBeVisible();
  await expect.poll(() => amounts(line(page, id))).toContain(45050);
});

test("a first plan skips blanked suggestions, takes a dollar sign and says what it can't read", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({
    seed: (db) =>
      db.exec("DELETE FROM budget_overrides; DELETE FROM budget_baselines"),
  });
  const { id } = await figures(request, url);
  await page.goto(url + "/budgets");
  const offer = page.getByRole("button", { name: "Review suggested budgets" });
  await offer.click();
  const apply = drawer(page).getByRole("button", { name: "Apply budgets" });
  await drawer(page).getByLabel("Groceries").fill("");
  await expect(apply).toBeEnabled();
  await drawer(page).getByLabel("Restaurants").fill("abc");
  await expect(drawer(page)).toContainText("Enter an amount like");
  await expect(apply).toBeDisabled();
  await drawer(page).getByLabel("Restaurants").fill("$1,250");
  await apply.click();
  await expect(apply).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (await figures(request, url)).item("Restaurants").baselineCents,
    )
    .toBe(125000);
  expect((await figures(request, url)).item("Groceries").budgeted).toBe(false);

  // The one left out gets its budget with the keyboard alone.
  await page.locator(`[data-unbudgeted="${id("Groceries")}"] button`).click();
  const amount = page.getByLabel("Monthly budget");
  await amount.press("Enter");
  await expect(amount).toBeVisible();
  await amount.fill("$325");
  await amount.press("Enter");
  await expect(amount).toHaveCount(0);
  await expect
    .poll(
      async () => (await figures(request, url)).item("Groceries").budgetCents,
    )
    .toBe(32500);
});

test("merging shows what will move, and Undo brings it back", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const added = await request.post(`${url}/api/v1/recurrings`, {
    headers: { origin: url },
    data: {
      name: "Coffee Club",
      amountCents: -1200,
      interval: "monthly",
      nextDate: "2026-03-28",
      categoryId: (await figures(request, url)).id("Coffee"),
    },
  });
  expect(added.ok()).toBe(true);
  const before = await figures(request, url);
  const coffee = before.id("Coffee");
  const restaurants = before.id("Restaurants");
  const usage = await (
    await request.get(`${url}/api/v1/categories/${coffee}/usage`)
  ).json();
  await page.goto(url + "/budgets");
  await page.getByRole("button", { name: "Manage Food" }).click();
  const form = drawer(page);
  await form.getByRole("combobox", { name: "Group or category" }).click();
  await page.getByRole("option", { name: "Coffee" }).click();
  await form.getByRole("combobox", { name: "Action" }).click();
  await page.getByRole("option", { name: "Merge" }).click();
  await expect(form.getByRole("button", { name: "Merge" })).toBeDisabled();
  await form.getByRole("combobox", { name: "Move contents to" }).click();
  await page.getByRole("option", { name: "Restaurants" }).click();
  const preview = form.locator("[data-preview]");
  expect(usage.recurrings).toBe(1);
  await expect(preview).toContainText(
    `${usage.transactions} transactions and 1 recurring bill move to Restaurants.`,
  );
  expect(await amounts(preview)).toEqual([
    before.item("Coffee").netSpendCents,
    before.item("Coffee").budgetCents,
  ]);
  await expect(preview).toContainText("added to the Restaurants budget.");
  await form.getByRole("button", { name: "Merge" }).click();

  await expect(line(page, coffee)).toHaveCount(0);
  const sum =
    before.item("Coffee").netSpendCents +
    before.item("Restaurants").netSpendCents;
  await expect.poll(() => amounts(line(page, restaurants))).toContain(sum);

  await undo(page, "Merged Coffee");
  await expect(line(page, coffee)).toBeVisible();
  await expect
    .poll(async () => (await figures(request, url)).budgets)
    .toEqual(before.budgets);
});

test("by keyboard: reorder, then switch budgeting off and on", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const before = await figures(request, url);
  const food = before.groups.find((g) => g.name === "Food")!;
  const names = async () =>
    (await figures(request, url)).groups
      .find((g) => g.name === "Food")!
      .categories.map((c) => c.name);
  await page.goto(url + "/budgets");
  await expect(line(page, before.id("Coffee"))).toBeVisible();

  await page.getByRole("button", { name: "Manage Food" }).press("Enter");
  await drawer(page).getByRole("button", { name: "Reorder" }).press("Enter");
  await drawer(page).getByRole("combobox", { name: "Reorder" }).press("Enter");
  const option = page.getByRole("option", { name: "Categories in Food" });
  await expect(option).toBeVisible();
  await page.keyboard.type("Categories in Food");
  await page.keyboard.press("Enter");
  const handle = drawer(page).getByRole("button", { name: /^Move Coffee\./ });
  await handle.focus();
  await page.keyboard.press("ArrowUp");
  await expect(handle).toBeFocused();
  await page.keyboard.press("ArrowUp");
  const first = food.categories.map((c) => c.name);
  await expect
    .poll(names)
    .toEqual(["Coffee", ...first.filter((n) => n !== "Coffee")]);
  await page.keyboard.press("Escape");
  const rows = page
    .getByRole("region", { name: "Food" })
    .locator("[data-line]");
  await expect(rows.first()).toHaveAttribute("data-line", before.id("Coffee"));

  const toggle = page.getByRole("switch", { name: /Use budgets/ });
  await toggle.press("Space");
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText(/-month average ·/)).toBeVisible();
  const off = await figures(request, url);
  expect(off.summary.mode).toBe("no-budget");
  await expect
    .poll(async () => (await amounts(page.locator("main"))).slice(0, 3))
    .toEqual([
      off.summary.netSpendCents,
      off.summary.averageCents,
      off.summary.averagePaceCents,
    ]);
  // The amounts are kept.
  expect(off.item("Coffee").budgetCents).toBe(
    before.item("Coffee").budgetCents,
  );
  await toggle.press("Space");
  await expect(line(page, before.id("Coffee"))).toBeVisible();
});

/** Holds matching requests until released. */
async function hold(page: Page, pattern: string, method = "GET") {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(pattern, async (route) => {
    if (route.request().method() === method) await held;
    await route.fallback();
  });
  return release;
}

test("another month shows only once all of it has answered", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const march = await figures(request, url);
  const february = await figures(request, url, "2026-02");
  const id = march.id("Groceries");
  const shown = (from: typeof march) => [
    from.item("Groceries").netSpendCents,
    from.item("Groceries").effectiveCents,
  ];
  await page.goto(url + "/budgets");
  await expect(line(page, id)).toBeVisible();
  const release = await hold(page, "**/api/v1/months/2026-02");
  const budgets = page.waitForResponse("**/api/v1/budgets?month=2026-02");
  await page.getByRole("button", { name: "Previous month" }).click();
  await budgets;
  await page.waitForTimeout(300);
  await expect(page.getByText("Free to spend in March")).toBeVisible();
  expect(await amounts(line(page, id))).toEqual(shown(march));
  release();
  await expect(page.getByText("Left over in February")).toBeVisible();
  await expect.poll(() => amounts(line(page, id))).toEqual(shown(february));
});

test("what shows before the server answers agrees with itself", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const api = await figures(request, url);
  const id = api.id("Groceries");
  const food = api.groups.find((g) => g.name === "Food")!;
  const groupBefore = api.budgets.groups.find(
    (g: { groupId: string }) => g.groupId === food.id,
  )!;
  const spent = api.item("Groceries").netSpendCents;
  const delta = 20000 - api.item("Groceries").budgetCents;
  await page.goto(url + "/budgets");
  const release = await hold(page, "**/api/v1/budgets/*", "PUT");
  await edit(page, id, "200", "This month only");
  await drawer(page).getByRole("button", { name: "Save budget" }).click();
  await expect.poll(() => amounts(line(page, id))).toEqual([spent, 20000]);
  await expect(line(page, id).getByRole("meter")).toHaveAttribute(
    "aria-valuetext",
    new RegExp(`Over by \\$${((spent - 20000) / 100).toFixed(2)}`),
  );
  // Group limit and Free to Spend move by the exact same delta before the reply.
  expect(await amounts(page.locator(`[data-group="${food.id}"]`))).toEqual([
    groupBefore.budgetedSpentCents,
    groupBefore.limitCents + delta,
  ]);
  const hero = page.locator('dl[aria-label="How it adds up"]');
  expect(await amounts(hero.locator(".."))).toEqual([
    Math.abs(api.summary.freeToSpendCents + delta),
    ...sumOf({
      ...api.summary,
      budgetCents: api.summary.budgetCents + delta,
      freeToSpendCents: api.summary.freeToSpendCents + delta,
    }),
  ]);
  release();
});

test("turning rollover on in a future month waits for the server instead of guessing", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const april = await figures(request, url, "2026-04");
  const id = april.id("Groceries");
  const before = april.item("Groceries");
  await page.goto(url + "/budgets?month=2026-04");
  await expect(line(page, id)).toBeVisible();
  const release = await hold(page, "**/api/v1/budgets/*", "PUT");
  await edit(page, id, "550", "This month only");
  await drawer(page)
    .getByRole("switch", { name: /Roll over what’s left/ })
    .click();
  await drawer(page).getByRole("button", { name: "Save budget" }).click();
  await page.waitForTimeout(250);
  // Old figures stay until the server supplies March's carried amount.
  expect(await amounts(line(page, id))).toEqual([
    before.netSpendCents,
    before.effectiveCents,
  ]);
  release();
  const march = (await figures(request, url, "2026-03")).item("Groceries");
  const carried = march.effectiveCents - march.netSpendCents;
  await expect
    .poll(() => amounts(line(page, id)))
    .toEqual([before.netSpendCents, 55000 + carried]);
});

test("Undo of an older change, or a failed one, ends as the server has it", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const id = (await figures(request, url)).id("Groceries");
  const budget = async () =>
    (await figures(request, url)).item("Groceries").budgetCents;
  await page.goto(url + "/budgets");
  const save = async (amount: string, cents: number) => {
    await edit(page, id, amount, "This month only");
    await drawer(page).getByRole("button", { name: "Save budget" }).click();
    await expect.poll(budget).toBe(cents);
    await expect.poll(() => amounts(line(page, id))).toContain(cents);
  };
  await save("500", 50000);
  await save("600", 60000);
  const toasts = page.locator(".toast", { hasText: "Groceries saved" });
  await expect(toasts).toHaveCount(2);
  // Newest first, so the last is the older one. The server keeps the newer
  // amount.
  await toasts.last().getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Partly undone")).toBeVisible();
  await expect.poll(() => amounts(line(page, id))).toContain(60000);
  expect(await budget()).toBe(60000);

  await save("700", 70000);
  await page.route("**/api/v1/undo", (route) => route.abort());
  await toasts.first().getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Couldn’t undo that")).toBeVisible();
  await page.waitForTimeout(500);
  expect(await amounts(line(page, id))).toContain(await budget());
});

test("overspending that rolls over is in the sum, with how long it takes to pay back", async ({
  demo,
  page,
  request,
}) => {
  // A roommate's part of a bill, not here yet.
  const url = await demo({
    seed: (db) =>
      db.exec(`INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents)
        SELECT id,'2026-03-25',40000 FROM recurrings
        WHERE merchant LIKE '%Rent%' AND deleted_at IS NULL LIMIT 1`),
  });
  const id = (await figures(request, url)).id("Groceries");
  const save = (month: string, rollover?: { mode: "on"; month: string }) =>
    request.put(`${url}/api/v1/budgets/${id}`, {
      headers: { origin: url },
      data: { month, amountCents: 20000, scope: "from-now-on", rollover },
    });
  expect((await save("2026-02")).ok()).toBe(true);
  await page.goto(url + "/budgets");
  await expect(line(page, id)).toContainText("Over by");
  await expect(line(page, id)).not.toContainText("to pay it back");

  expect((await save("2026-02", { mode: "on", month: "2026-02" })).ok()).toBe(
    true,
  );
  const { summary, item } = await figures(request, url);
  const { rolloverInCents, leftCents } = item("Groceries");
  expect(rolloverInCents).toBeLessThan(0);
  const months = Math.ceil(-leftCents / 20000);
  expect(months).toBeGreaterThan(1);

  await page.reload();
  await expect(line(page, id)).toContainText(
    `${months} months of budget to pay it back`,
  );
  await expect(line(page, id).getByRole("meter")).toHaveAttribute(
    "aria-valuetext",
    /months of budget to pay it back/,
  );
  const sum = page.locator('dl[aria-label="How it adds up"]');
  expect(summary.expectedBackCents).toBe(40000);
  expect(await amounts(sum)).toEqual(sumOf(summary));
  await expect(sum).toContainText(/Expected back− \$400/);
  expect(await amounts(sum.locator("div", { hasText: "Rolled over" }))).toEqual(
    [-rolloverInCents],
  );
  await expect(sum).toContainText(/Rolled over from earlier months− \$/);

  // A month that is over has already passed it on.
  await page.goto(url + "/budgets?month=2026-02");
  await expect(line(page, id)).toContainText("Over by");
  await expect(line(page, id)).not.toContainText("to pay it back");
});

test("a refunded month is never written with two minus signs", async ({
  demo,
  page,
}) => {
  const url = await demo();
  await page.route("**/api/v1/months/*", async (route) => {
    const response = await route.fetch();
    const month = await response.json();
    await route.fulfill({
      json: {
        ...month,
        nonRecurringSpendCents: -2000,
        netSpendCents: -2000,
      },
    });
  });
  await page.goto(url + "/budgets");
  await expect(page.locator('dl[aria-label="How it adds up"]')).toContainText(
    /Spent so far−\$20(?!.*−\s*−)/,
  );
});

test("a category without its own colour uses its group’s", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const food = (await figures(request, url)).groups.find(
    (g) => g.name === "Food",
  )!;
  const write = { origin: url, "content-type": "application/json" };
  await request.patch(`${url}/api/v1/category-groups/${food.id}`, {
    headers: write,
    data: { colour: "#c23933" },
  });
  const created = await (
    await request.post(`${url}/api/v1/categories`, {
      headers: write,
      data: { name: "Market", groupId: food.id },
    })
  ).json();
  await request.put(`${url}/api/v1/budgets/${created.id}`, {
    headers: write,
    data: { month: MONTH, amountCents: 10000, scope: "from-now-on" },
  });
  await page.goto(url + "/budgets");
  await expect(
    line(page, created.id).locator("[data-category]"),
  ).toHaveAttribute("style", /--chart-8/);
});

test("the month buttons wait for today", async ({ demo, page }) => {
  const url = await demo();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const release = await hold(page, "**/api/v1/status");
  await page.goto(url + "/budgets");
  const next = page.getByRole("button", { name: "Next month" });
  await expect(next).toBeDisabled();
  release();
  await next.click();
  await expect(page).toHaveURL(/month=2026-04/);
  expect(errors).toEqual([]);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true });

  test("the answer is in view and unbudgeted spending gets a budget", async ({
    demo,
    page,
    request,
  }) => {
    const url = await demo();
    const before = await figures(request, url);
    const id = before.id("Groceries");
    // Take the budget away, so there is spending without one.
    await request.delete(
      `${url}/api/v1/budgets/${id}?month=2025-03&scope=from-now-on`,
      { headers: { origin: url } },
    );
    const cleared = await figures(request, url);
    expect(cleared.item("Groceries").budgeted).toBe(false);
    await page.goto(url + "/budgets");
    const breakdown = page.locator("[data-statement] summary");
    await expect(breakdown).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[aria-label="How it adds up"]')).toBeHidden();
    await expect(
      page
        .getByRole("region", { name: /Needs a look/ })
        .getByText("Restaurants"),
    ).toBeInViewport();
    await breakdown.tap();
    await expect(
      page.locator('dl[aria-label="How it adds up"]'),
    ).toBeInViewport({ ratio: 1 });
    const row = page.locator(`[data-unbudgeted="${id}"]`);
    expect(await amounts(row)).toEqual([
      cleared.item("Groceries").netSpendCents,
    ]);
    await row.getByRole("button", { name: /Set a budget/ }).tap();
    await drawer(page).getByLabel("Monthly budget").fill("325");
    await drawer(page).getByRole("button", { name: "From now on" }).tap();
    await drawer(page).getByRole("button", { name: "Save budget" }).tap();
    await expect(row).toHaveCount(0);
    await expect.poll(() => amounts(line(page, id))).toContain(32500);
    expect((await figures(request, url)).item("Groceries").budgetCents).toBe(
      32500,
    );
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBe(0);
  });

  test("a handle drags down without swiping the drawer away", async ({
    demo,
    page,
    context,
    request,
  }) => {
    const url = await demo();
    await page.goto(url + "/budgets");
    await page.getByRole("button", { name: "Manage Food" }).tap();
    await drawer(page).getByRole("button", { name: "Reorder" }).tap();
    const handle = drawer(page).getByRole("button", { name: /^Move Home\./ });
    await expect(handle).toBeInViewport();
    // Let the drawer finish sliding in before measuring.
    await page.waitForTimeout(500);
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2;
    let y = box.y + box.height / 2;
    const touch = await context.newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd") =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    await send("touchStart");
    for (let i = 0; i < 20; i++) {
      y += 11;
      await send("touchMove");
    }
    await send("touchEnd");
    await page.waitForTimeout(600);
    await expect(
      page.getByRole("dialog", { name: "Organize budgets" }),
    ).toBeVisible();
    await expect
      .poll(async () =>
        (await figures(request, url)).groups.findIndex(
          (g) => g.name === "Home",
        ),
      )
      .toBeGreaterThan(2);
  });
});

test("the spending average persists and rejects unsupported windows", async ({
  page,
  demo,
  request,
}) => {
  const url = await demo();
  const endpoint = url + "/api/v1/spending-average";
  await page.goto(url + "/settings");
  const selected = (months: number) =>
    page.getByRole("button", { name: months + " months", exact: true });
  await expect(selected(6)).toHaveAttribute("aria-pressed", "true");
  await selected(12).click();
  await expect
    .poll(async () => (await (await request.get(endpoint)).json()).months)
    .toBe(12);
  await page.reload();
  await expect(selected(12)).toHaveAttribute("aria-pressed", "true");
  for (const months of [0, 3.5, 13])
    expect(
      (
        await request.patch(endpoint, {
          headers: { origin: url },
          data: { months },
        })
      ).status(),
    ).toBe(400);
});
