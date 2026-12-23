// The transaction drawer on the demo household, against the API's own answers.
import { AxeBuilder } from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import { formatMoney } from "../apps/web/src/lib/money.ts";
import { spreadAmount } from "../packages/domain/src/splits.ts";
import { test, expect, waitForTransitions } from "./support/app.ts";

interface Row {
  id: string;
  merchant: string;
  description: string;
  date: string;
  amountCents: number;
  categoryId: string | null;
  type: string | null;
  excluded: boolean;
  reviewed: boolean;
  notes: string | null;
  spreadMonths: number;
  splits: { categoryId: string | null; amountCents: number }[];
  tags: { name: string }[];
  pair: { partnerId: string } | null;
  refundOf: string | null;
  refunds: { id: string }[];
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

const drawer = (page: Page) => page.locator(".drawer-popup");
/** The words for screen readers carry the whole figure, so read the drawn one. */
const figures = (page: Page, within: string) =>
  drawer(page).locator(`${within} [data-money] [aria-hidden]`);

/** The drawer shows this row, with the server's figure for it. */
async function shows(
  page: Page,
  api: APIRequestContext,
  base: string,
  id: string,
) {
  const row = await one(api, base, id);
  await expect(page.locator(`[data-detail="${id}"]`)).toBeVisible();
  await expect(drawer(page).getByRole("heading")).toHaveText(row.merchant);
  await expect(
    drawer(page).locator("[data-money] [aria-hidden]").first(),
  ).toHaveText(formatMoney(row.amountCents, "flow", "auto"));
  return row;
}

const tab = (page: Page, name: string) =>
  drawer(page).getByRole("button", { name, exact: true }).click();

async function choose(page: Page, label: string, option: string) {
  await drawer(page).getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("opens from the list, steps without closing, follows the pair, and every edit can be taken back", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const rows = await listed(page.request, url);
  await page.goto(url + "/transactions");
  await page.locator(`[data-txn="${rows[1]!.id}"] button`).first().click();
  await expect(page).toHaveURL(new RegExp(`/transactions/${rows[1]!.id}`));
  const row = await shows(page, request, url, rows[1]!.id);
  await expect(drawer(page).locator("dl")).toContainText(row.description);

  await drawer(page).getByRole("button", { name: "Next transaction" }).click();
  await shows(page, request, url, rows[2]!.id);
  await drawer(page)
    .getByRole("button", { name: "Previous transaction" })
    .click();
  await shows(page, request, url, rows[1]!.id);

  const id = rows[1]!.id;
  const server = () => one(request, url, id);
  const name = drawer(page).getByLabel("Merchant");
  await name.fill("Corner table");
  await name.press("Enter");
  await expect.poll(async () => (await server()).merchant).toBe("Corner table");
  await expect(
    page.locator(`[data-txn="${id}"]`).getByText("Corner table"),
  ).toBeAttached();
  await drawer(page)
    .getByRole("button", { name: "Use the bank’s name" })
    .click();
  await expect.poll(async () => (await server()).merchant).toBe(row.merchant);

  const currentCategory = await drawer(page)
    .getByRole("combobox", { name: "Category" })
    .textContent();
  await choose(
    page,
    "Category",
    currentCategory?.trim() === "Coffee" ? "Groceries" : "Coffee",
  );
  await expect(drawer(page)).toContainText("Set by you");
  await expect
    .poll(async () => (await server()).categoryId)
    .not.toBe(row.categoryId);
  await choose(page, "Type", "Income");
  await expect.poll(async () => (await server()).type).toBe("income");

  await drawer(page).getByLabel("Add a tag").fill("Trip");
  await drawer(page).getByLabel("Add a tag").press("Enter");
  await expect
    .poll(async () => (await server()).tags.map((t) => t.name))
    .toEqual(["Trip"]);
  await drawer(page).getByRole("button", { name: "Remove tag Trip" }).click();
  await expect.poll(async () => (await server()).tags).toEqual([]);

  // Typed and left without Enter: stepping on still saves it, to this row.
  await drawer(page).getByLabel("Note").fill("Window seat");
  await drawer(page).getByRole("button", { name: "Next transaction" }).click();
  await expect.poll(async () => (await server()).notes).toBe("Window seat");
  expect((await one(request, url, rows[2]!.id)).notes).toBeNull();
  await drawer(page)
    .getByRole("button", { name: "Previous transaction" })
    .click();

  await drawer(page)
    .getByRole("checkbox", { name: "Leave out of totals" })
    .click();
  await expect.poll(async () => (await server()).excluded).toBe(true);
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect.poll(async () => (await server()).excluded).toBe(false);
  await expect(drawer(page)).toBeVisible();

  await tab(page, "History");
  await expect(
    drawer(page).getByRole("button", { name: "Undo: Added tag Trip" }),
  ).toHaveCount(0);
  await drawer(page)
    .getByRole("button", { name: "Undo: Removed tag Trip" })
    .click();
  await expect
    .poll(async () => (await server()).tags.map((t) => t.name))
    .toEqual(["Trip"]);
  await expect(drawer(page)).toContainText("Restored tag Trip");
  await drawer(page).getByRole("button", { name: "Undo: Note added" }).click();
  await expect.poll(async () => (await server()).notes).toBeNull();

  // The other side of a transfer, with its own figure, back again, and Escape closes in one step.
  const transfers = await listed(page.request, url, "types=transfer");
  let paired: Row | undefined;
  for (const candidate of transfers) {
    const full = await one(request, url, candidate.id);
    if (full.pair && full.amountCents < 0) {
      paired = full;
      break;
    }
  }
  const other = await one(request, url, paired!.pair!.partnerId);
  await page.goto(`${url}/transactions/${paired!.id}`);
  await shows(page, request, url, paired!.id);
  const link = drawer(page).getByRole("button", {
    name: /Other side of this transfer/,
  });
  await expect(link).toContainText(other.merchant);
  await expect(link.locator("[data-money] [aria-hidden]")).toHaveText(
    formatMoney(other.amountCents, "flow"),
  );
  await expect(link.locator("[data-money]")).not.toHaveClass(/text-good/);
  await link.click();
  await shows(page, request, url, other.id);
  await page.goBack();
  await shows(page, request, url, paired!.id);
  await link.click();
  await shows(page, request, url, other.id);
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toHaveCount(0);
});

test("a split waits until it adds up, and a spread shows each month first", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const row = (await listed(page.request, url)).find(
    (r) => r.amountCents < -2000 && !r.splits.length && r.type === "regular",
  )!;
  const total = -row.amountCents;
  await page.goto(`${url}/transactions/${row.id}`);
  await tab(page, "Split");
  const left = figures(page, "[role=status]");
  const save = drawer(page).getByRole("button", { name: "Save split" });
  await expect(left).toHaveText(formatMoney(total, "balance", "auto"));
  await expect(save).toBeDisabled();

  const amounts = drawer(page).getByLabel("Amount", { exact: true });
  await amounts.first().fill("12.34");
  await expect(left).toHaveText(formatMoney(total - 1234, "balance", "auto"));
  await expect(save).toBeDisabled();
  await amounts.first().fill("99999");
  await expect(drawer(page).getByRole("status")).toContainText("Over by");
  await amounts.first().fill("12.34");
  await drawer(page)
    .getByRole("button", { name: "The rest goes here" })
    .last()
    .click();
  await expect(left).toHaveText("$0");
  await choose(page, "Part 2 category", "Coffee");
  await save.click();
  await expect
    .poll(async () =>
      (await one(request, url, row.id)).splits
        .map((s) => s.amountCents)
        .sort((a, b) => a - b),
    )
    .toEqual([-1234, -(total - 1234)].sort((a, b) => a - b));

  // Details shows the split's categories instead of editing the parent's, and C opens Split.
  await tab(page, "Details");
  await expect(
    drawer(page).getByRole("combobox", { name: "Category" }),
  ).toHaveCount(0);
  await expect(drawer(page)).toContainText("Split into 2 parts");
  await page.keyboard.press("c");
  await expect(save).toBeVisible();

  // Three-way thirds by percentage, to the cent, sharing the parent's sign.
  await drawer(page).getByRole("button", { name: "Add a part" }).click();
  for (const [part, pct] of [
    [1, "33.33"],
    [2, "33.33"],
    [3, "33.34"],
  ] as const) {
    await drawer(page)
      .getByRole("button", { name: `Part ${part} as a percentage` })
      .click();
    await drawer(page)
      .getByLabel("Percent", { exact: true })
      .nth(part - 1)
      .fill(pct);
  }
  await expect(left).toHaveText("$0");
  await save.click();
  await expect
    .poll(async () => (await one(request, url, row.id)).splits)
    .toHaveLength(3);
  const thirds = (await one(request, url, row.id)).splits;
  expect(thirds.every((s) => s.amountCents < 0)).toBe(true);
  expect(thirds.reduce((sum, s) => sum + s.amountCents, 0)).toBe(
    row.amountCents,
  );

  await drawer(page).getByRole("button", { name: "Remove split" }).click();
  await expect
    .poll(async () => (await one(request, url, row.id)).splits)
    .toEqual([]);
  expect((await one(request, url, row.id)).categoryId).toBe(row.categoryId);

  await tab(page, "Spread");
  await drawer(page).getByRole("button", { name: "6 months" }).click();
  await expect(figures(page, "ul")).toHaveText(
    spreadAmount(row.amountCents, 6).map((c) => formatMoney(c, "flow")),
  );
  expect((await one(request, url, row.id)).spreadMonths).toBe(1);
  await drawer(page)
    .getByRole("button", { name: "Spread it over 6 months" })
    .click();
  await expect
    .poll(async () => (await one(request, url, row.id)).spreadMonths)
    .toBe(6);
  await drawer(page).getByRole("button", { name: "Off" }).click();
  await drawer(page).getByRole("button", { name: "Stop spreading" }).click();
  await expect
    .poll(async () => (await one(request, url, row.id)).spreadMonths)
    .toBe(1);
});

test("the keyboard alone opens it, moves, edits, undoes and leaves", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const rows = await listed(page.request, url);
  await page.goto(url + "/transactions");
  await page.locator(`[data-txn="${rows[0]!.id}"] button`).first().focus();
  await page.keyboard.press("Enter");
  await shows(page, request, url, rows[0]!.id);
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await shows(page, request, url, rows[2]!.id);
  await page.keyboard.press("k");
  await shows(page, request, url, rows[1]!.id);
  const server = () => one(request, url, rows[1]!.id);

  await page.keyboard.press("n");
  await expect(drawer(page).getByLabel("Note")).toBeFocused();
  await page.keyboard.type("jk, typed, stays a note");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await server()).notes)
    .toBe("jk, typed, stays a note");
  await page.keyboard.press("x");
  await expect.poll(async () => (await server()).excluded).toBe(true);
  await page.keyboard.press("z");
  await expect.poll(async () => (await server()).excluded).toBe(false);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await server()).reviewed).toBe(true);
  await page.keyboard.press("c");
  await expect(
    drawer(page).getByRole("combobox", { name: "Category" }),
  ).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(drawer(page)).toHaveCount(0);
  await expect(
    page.locator(`[data-txn="${rows[1]!.id}"] button`).first(),
  ).toBeFocused();
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 780 } });

  test("answers a transfer question and fits the screen", async ({
    demo,
    page,
    request,
  }) => {
    const url = await demo();
    const asked = (await listed(page.request, url, "needsReview=1")).find(
      (r) => r.type === "transfer",
    )!;
    await page.goto(`${url}/transactions/${asked.id}`);
    await shows(page, request, url, asked.id);
    await drawer(page).getByRole("button", { name: "Someone else" }).tap();
    await expect
      .poll(async () => (await one(request, url, asked.id)).type)
      .toBe("regular");
    await expect(
      drawer(page).getByRole("button", { name: "Own account" }),
    ).toHaveCount(0);
    for (const name of ["Details", "Split", "Spread", "History"]) {
      await drawer(page).getByRole("button", { name, exact: true }).tap();
      expect(
        await drawer(page).evaluate((el) =>
          [...el.querySelectorAll("*")].every(
            (child) => child.getBoundingClientRect().right <= innerWidth,
          ),
        ),
        name,
      ).toBe(true);
    }
  });
});

test("what was set on one can be done for all with its name, and undone as one", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const tacos = await listed(request, url, "search=taco");
  const row = tacos[0]!;
  const name = row.merchant;
  const types = async () =>
    (await listed(request, url, "search=taco"))
      .filter((r) => r.merchant === name)
      .map((r) => r.type);
  const before = await types();
  const others = before.length - 1;
  expect(others).toBeGreaterThan(1);
  const offer = drawer(page).getByRole("region", { name: "Same for all" });

  await page.goto(`${url}/transactions/${row.id}`);
  await shows(page, request, url, row.id);
  await expect(offer).toHaveCount(0);
  await choose(page, "Type", "Transfer");
  await expect(offer).toContainText(`Same for every “${name}”?`);
  await expect(offer).toContainText("Count it as a transfer");
  await waitForTransitions(page);
  const axe = await new AxeBuilder({ page }).include(".drawer-popup").analyze();
  expect(axe.violations).toEqual([]);

  // Something else changed since the count was shown: nothing is written.
  await page.route("**/api/v1/rules", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 409,
          json: { error: { code: "conflict", message: "It has changed." } },
        })
      : route.continue(),
  );
  const go = offer.getByRole("button", {
    name: `Do the same for ${others} others`,
  });
  await go.click();
  await expect(
    page.getByText("Couldn’t save that change").first(),
  ).toBeVisible();
  await page.unroute("**/api/v1/rules");

  await go.click();
  await expect(offer).toHaveCount(0);
  await expect.poll(types).toEqual(before.map(() => "transfer"));

  // One undo takes back the rule and all it changed, but not the first choice.
  await drawer(page).locator("[data-detail]").focus();
  await page.keyboard.press("z");
  await expect
    .poll(async () => (await types()).filter((t) => t === "transfer").length)
    .toBe(1);
  await expect(offer).toBeVisible();

  // With that choice gone too, there is nothing left to repeat.
  await page.keyboard.press("z");
  await expect.poll(types).toEqual(before);
  await expect(offer).toHaveCount(0);
});

test("a refused change goes back, and a row that is gone says so", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const row = (await listed(page.request, url))[0]!;
  await page.route("**/api/v1/transactions/*", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 500, json: { error: "Not today." } })
      : route.continue(),
  );
  await page.goto(`${url}/transactions/${row.id}`);
  await drawer(page)
    .getByRole("checkbox", { name: "Leave out of totals" })
    .click();
  await expect(
    page.getByText("Couldn’t save that change").first(),
  ).toBeVisible();
  await expect(
    drawer(page).getByRole("checkbox", { name: "Leave out of totals" }),
  ).not.toBeChecked();
  expect((await one(request, url, row.id)).excluded).toBe(row.excluded);

  await page.goto(`${url}/transactions/nothing-here`);
  await expect(drawer(page)).toContainText("This transaction isn’t here");
});

test("Undo for all reverts a shared edit, refund links work, positive splits keep their sign, and flagged splits say so", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const rows = await listed(page.request, url);
  const pair = rows.filter((r) => !r.excluded).slice(0, 2);
  const bulk = await request.post(`${url}/api/v1/transactions/bulk`, {
    headers: { origin: url },
    data: { ids: pair.map((r) => r.id), count: 2, excluded: true },
  });
  expect(bulk.ok()).toBe(true);

  await page.goto(`${url}/transactions/${pair[0]!.id}`);
  await tab(page, "History");
  await drawer(page)
    .getByRole("button", { name: "Undo for all: Left out of totals" })
    .click();
  await expect
    .poll(async () => (await one(request, url, pair[0]!.id)).excluded)
    .toBe(false);
  await expect
    .poll(async () => (await one(request, url, pair[1]!.id)).excluded)
    .toBe(false);

  // Positive (refund) split preserves positive sign and links to its purchase.
  const positive = rows.find((r) => r.amountCents > 200 && !r.splits.length)!;
  let refund: Row | undefined;
  for (const r of rows.filter((item) => item.amountCents > 0)) {
    const full = await one(request, url, r.id);
    if (full.refundOf) {
      refund = full;
      break;
    }
  }
  if (refund) {
    await page.goto(`${url}/transactions/${refund.id}`);
    await shows(page, request, url, refund.id);
    const toPurchase = drawer(page).getByRole("button", { name: /Refund of/ });
    await toPurchase.click();
    await shows(page, request, url, refund.refundOf!);
    await expect(
      drawer(page).getByRole("button", { name: /Refunded/ }),
    ).toBeVisible();
  }

  await page.goto(`${url}/transactions/${positive.id}`);
  await tab(page, "Split");
  await drawer(page).getByLabel("Amount", { exact: true }).first().fill("1.00");
  await drawer(page)
    .getByRole("button", { name: "The rest goes here" })
    .last()
    .click();
  await drawer(page).getByRole("button", { name: "Save split" }).click();
  await expect
    .poll(async () => (await one(request, url, positive.id)).splits)
    .toHaveLength(2);
  const posSplits = (await one(request, url, positive.id)).splits;
  expect(posSplits.every((s) => s.amountCents > 0)).toBe(true);
  expect(posSplits.reduce((sum, s) => sum + s.amountCents, 0)).toBe(
    positive.amountCents,
  );

  // A flagged split after posting says so and can be confirmed directly.
  const target = rows.find((r) => r.amountCents < -2000 && !r.splits.length)!;
  const real = await one(request, url, target.id);
  const half = Math.trunc(real.amountCents / 2);
  const diff = real.amountCents - half;
  await page.route(`**/api/v1/transactions/${target.id}`, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          status: 200,
          json: {
            ...real,
            splits: [
              {
                id: "s1",
                categoryId: real.categoryId,
                amountCents: half,
                excluded: false,
                flagged: false,
              },
              {
                id: "s2",
                categoryId: null,
                amountCents: diff,
                excluded: false,
                flagged: true,
              },
            ],
          },
        })
      : route.continue(),
  );
  await page.goto(`${url}/transactions/${target.id}`);
  await expect(drawer(page)).toContainText(
    "The bank amount changed after you split this.",
  );
  await drawer(page).getByRole("button", { name: "Review split" }).click();
  await expect(drawer(page)).toContainText(
    "Added for the difference when the bank amount changed",
  );
  await expect(
    drawer(page).getByRole("button", { name: "Save split" }),
  ).toBeEnabled();
});

test("History undo updates the list rows behind the drawer", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const pair = (await listed(page.request, url))
    .filter((r) => !r.excluded)
    .slice(0, 2);
  const bulk = await request.post(`${url}/api/v1/transactions/bulk`, {
    headers: { origin: url },
    data: { ids: pair.map((r) => r.id), count: 2, excluded: true },
  });
  expect(bulk.ok()).toBe(true);

  await page.goto(url + "/transactions");
  await page.locator(`[data-txn="${pair[0]!.id}"] button`).first().click();
  await tab(page, "History");
  await drawer(page)
    .getByRole("button", { name: "Undo for all: Left out of totals" })
    .click();
  await expect
    .poll(async () => (await one(request, url, pair[1]!.id)).excluded)
    .toBe(false);
  await page.keyboard.press("Escape");
  for (const row of pair)
    await expect(
      page.locator(`[data-txn="${row.id}"]`).getByText("Excluded"),
    ).toHaveCount(0);
});

for (const [width, scheme] of [
  [360, "dark"],
  [1440, "light"],
] as const)
  test(`the drawer passes axe and keeps still at ${width} ${scheme}`, async ({
    demo,
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const url = await demo();
    const row = (await listed(page.request, url))[0]!;
    await page.goto(`${url}/transactions/${row.id}`);
    for (const name of ["Details", "Split", "Spread", "History"]) {
      await tab(page, name);
      await waitForTransitions(page);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(
        violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
        name,
      ).toEqual([]);
    }
  });
