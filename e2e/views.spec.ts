// Saved views on the demo household, against the analytics API's own answers.
import { readFile } from "node:fs/promises";
import { AxeBuilder } from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import { formatMoney } from "../apps/web/src/lib/money.ts";
import {
  linesOf,
  rowsBehind,
  toCsv,
  type Draft,
  type Result,
  type SavedQuery,
} from "../apps/web/src/screens/views/words.ts";
import { expect, settled, test } from "./support/app.ts";

const YEAR = { last: 12, unit: "month", until: "today" } as const;
const money = (cents: number) => formatMoney(cents);
const headline = (cents: number) => formatMoney(cents, "balance", "auto");
const slot = (page: Page, name: string) => page.locator(`[data-slot=${name}]`);
const address = (draft: Draft) =>
  `/views/new?draft=${encodeURIComponent(JSON.stringify(draft))}`;

async function ask(api: APIRequestContext, base: string, query: SavedQuery) {
  const response = await api.post(`${base}/api/v1/analytics`, {
    data: { kind: "query", ...query },
    headers: { origin: base },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as Result;
}

/** The total on screen is the server's. */
const total = (page: Page) =>
  slot(page, "total").locator("[data-money] > [aria-hidden]").first();

async function choose(page: Page, label: string, option: string) {
  const field = page.getByRole("combobox", { name: label, exact: true });
  const list = page.getByRole("listbox");
  await expect(list).toHaveCount(0);
  await field.click();
  // A list that has only just opened lets a very quick click pass.
  await expect(async () => {
    if (await list.count())
      await list
        .getByRole("option", { name: option, exact: true })
        .click({ timeout: 500 });
    await expect(field).toHaveText(option, { timeout: 500 });
  }).toPass();
}

const DRAFTS: Draft[] = [
  {
    name: "Table",
    show: "table",
    query: {
      measure: "spending",
      range: YEAR,
      groupBy: ["group", "category"],
      limit: 25,
    },
  },
  {
    name: "Bars",
    show: "bars",
    query: {
      measure: "spending",
      range: YEAR,
      groupBy: ["month", "group"],
      limit: 5,
    },
  },
  {
    name: "Line",
    show: "line",
    query: {
      measure: "net",
      range: YEAR,
      groupBy: ["month"],
      compare: "previous-period",
    },
  },
  {
    name: "Donut",
    show: "donut",
    query: {
      measure: "average",
      range: YEAR,
      groupBy: ["category"],
      limit: 5,
    },
  },
  {
    name: "Figure",
    show: "figure",
    query: { measure: "income", range: YEAR, compare: "last-year" },
  },
];

test("each way of showing it has the API's figures, and so do its exports", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  for (const draft of DRAFTS) {
    const result = await ask(request, url, draft.query);
    await page.goto(url + address(draft));
    await expect(total(page)).toHaveText(headline(result.total));
    await settled(page);
    const answer = slot(page, "answer");
    if (draft.show === "bars" || draft.show === "line") {
      await answer.getByRole("button", { name: "Show as table" }).click();
      for (const group of result.groups) {
        const cells = group.groups?.filter((g) => g.value) ?? [group];
        const row = answer
          .getByRole("row")
          .nth(1 + result.groups.indexOf(group));
        for (const cell of cells) {
          await expect(row).toContainText(money(cell.value));
          if (cell.previous !== undefined)
            await expect(row).toContainText(money(cell.previous));
        }
      }
    } else if (draft.show !== "figure") {
      const lines = linesOf(result, draft.show);
      const rows = answer.locator(
        draft.show === "table" ? "tbody tr" : "figure + ul li",
      );
      await expect(rows).toHaveCount(lines.length);
      for (const [i, line] of lines.entries()) {
        await expect(rows.nth(i)).toContainText(
          line.labels.findLast((label) => label !== "Total")!,
        );
        await expect(rows.nth(i)).toContainText(money(line.value));
      }
    }
    if (result.previousTotal !== undefined)
      await expect(slot(page, "change")).toContainText(
        money(Math.abs(result.total - result.previousTotal)),
      );

    const save = async (name: RegExp) => {
      await page.getByRole("button", { name: "Export" }).click();
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("menuitem", { name }).click(),
      ]);
      expect(file.suggestedFilename()).toContain(
        `${draft.name} ${result.range.from} to ${result.range.to}`,
      );
      return readFile(await file.path());
    };
    expect((await save(/CSV/)).toString("utf8")).toBe(
      toCsv(result, draft.show),
    );
    const picture = await save(/PNG/);
    expect(picture.subarray(1, 4).toString()).toBe("PNG");
    expect(picture.readUInt32BE(16)).toBe(1920);
    await settled(page);
  }
});

test("every figure in a table is the sum of the rows it leads to", async ({
  demo,
  request,
}) => {
  const url = await demo();
  const range = { from: "2025-11-10", to: "2026-03-18" };
  const asked: SavedQuery[] = [
    { measure: "spending", range, groupBy: ["group", "category"] },
    { measure: "spending", range, groupBy: ["month", "account"], date: "cash" },
    { measure: "income", range, groupBy: ["week"] },
    { measure: "net", range, groupBy: ["account"], includeExcluded: true },
    { measure: "net", range, groupBy: ["type"] },
    { measure: "count", range, groupBy: ["category"], filters: "pending=0" },
  ];
  for (const query of asked) {
    const result = await ask(request, url, query);
    for (const line of [
      { keys: [], value: result.total },
      ...linesOf(result, "table"),
    ]) {
      const behind = rowsBehind(result, query, line.keys);
      const response = await request.get(
        `${url}/api/v1/transactions/totals?${new URLSearchParams(behind)}`,
      );
      expect(response.ok(), JSON.stringify(behind)).toBe(true);
      const totals = await response.json();
      const value =
        query.measure === "count"
          ? totals.count
          : query.measure === "spending"
            ? 0 - totals.netCents
            : totals.netCents;
      expect(value, JSON.stringify([query, behind])).toBe(line.value);
    }
  }
});

test("a view is built, saved, changed, undone, copied and deleted", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.goto(url + "/views");
  await page.getByRole("link", { name: "New view" }).click();
  await expect(page.locator("[data-kind=bars] svg")).toBeVisible();
  await choose(page, "Group by", "Month");
  // Fewer, taller bars: the drawing keeps to its frame.
  await expect
    .poll(() =>
      page
        .locator("[data-kind=bars]")
        .evaluate(
          (el) =>
            el.querySelector("svg")!.getBoundingClientRect().height -
            el.getBoundingClientRect().height,
        ),
    )
    .toBe(0);
  await choose(page, "Then by", "Category");
  await page.getByRole("button", { name: "This month" }).click();
  await page.getByRole("button", { name: "Last 12 months" }).click();
  await page.keyboard.press("Escape");
  // Two lists make no donut, and one figure no line.
  const shows = page
    .getByRole("group", { name: "Show as" })
    .getByRole("button");
  await expect(shows).toHaveText(["Bars", "Line", "Table"]);
  await shows.filter({ hasText: "Line" }).click();
  await page.getByRole("button", { name: "Filter" }).click();
  await page.getByRole("menuitem", { name: "Group", exact: true }).click();
  await page.getByRole("menuitem", { name: "Food", exact: true }).click();

  const { groups } = await (
    await request.get(url + "/api/v1/category-groups?limit=100")
  )
    .json()
    .then((body) => ({ groups: body.items as { id: string; name: string }[] }));
  const food = groups.find((g) => g.name === "Food")!;
  const query: SavedQuery = {
    measure: "spending",
    range: YEAR,
    groupBy: ["month", "category"],
    limit: 7,
    filters: `groups=${food.id}`,
  };
  await expect(total(page)).toHaveText(
    headline((await ask(request, url, query)).total),
  );
  await page.getByLabel("Name").fill("Eating by month");
  await expect(page).toHaveURL(/draft=.*Eating/);
  // Nothing is lost to a reload.
  await page.reload();
  await expect(page.getByLabel("Name")).toHaveValue("Eating by month");
  await page.getByRole("button", { name: "Save view" }).click();
  await expect(page).toHaveURL(/\/views\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  // The demo household has views of its own.
  const list = async () =>
    (
      (await (await request.get(url + "/api/v1/views")).json())
        .items as (Draft & { id: string })[]
    ).filter((view) => view.name.startsWith("Eating"));
  // The dates are kept as they were said.
  expect(await list()).toMatchObject([
    { name: "Eating by month", show: "line", query },
  ]);

  await page.getByRole("button", { name: "Table", exact: true }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("View changed")).toBeVisible();
  await expect.poll(async () => (await list())[0]!.show).toBe("table");
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(
    page.getByRole("button", { name: "Line", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  await expect.poll(async () => (await list())[0]!.show).toBe("line");

  await page.getByRole("button", { name: "More for this view" }).click();
  await page.getByRole("menuitem", { name: "Make a copy" }).click();
  await expect(
    page.getByRole("heading", { name: "Eating by month copy" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "More for this view" }).click();
  await page.getByRole("menuitem", { name: "Delete view" }).click();
  await expect(page).toHaveURL(/\/views$/);
  const eating = page.locator("[data-view]", { hasText: /^Eating/ });
  await expect(eating).toHaveCount(1);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(eating).toHaveCount(2);
  await expect.poll(async () => (await list()).length).toBe(2);
});

test("a view is built and saved with the keyboard alone", async ({
  demo,
  page,
}) => {
  const url = await demo();
  await page.goto(url + "/views/new");
  await expect(total(page)).toBeVisible();
  const by = page.getByRole("combobox", { name: "Group by" });
  await by.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Acc");
  await page.keyboard.press("Enter");
  await expect(by).toHaveText(/Account/);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Bars" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-kind=donut]")).toBeVisible();
  await page.getByLabel("Name").focus();
  await page.keyboard.type("By account");
  await page.getByRole("button", { name: "Save view" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/views\/[0-9a-f-]{36}$/);
});

test("a view outlives its category, and trouble says what is wrong", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const headers = { origin: url };
  const groups = (
    await (await request.get(url + "/api/v1/category-groups?limit=100")).json()
  ).items as { categories: { id: string; name: string }[] }[];
  const coffee = groups
    .flatMap((g) => g.categories)
    .find((c) => c.name === "Coffee")!;
  const made = await request.post(url + "/api/v1/views", {
    headers,
    data: {
      name: "Coffee",
      show: "bars",
      query: {
        measure: "spending",
        range: YEAR,
        groupBy: ["month"],
        filters: `categories=${coffee.id}`,
      },
    },
  });
  const { view } = await made.json();
  // Only a category of the same type can take over from another.
  const kept = groups
    .find((g) => g.categories.includes(coffee))!
    .categories.find((c) => c !== coffee)!;
  const gone = await request.post(
    `${url}/api/v1/categories/${coffee.id}/merge`,
    { headers, data: { intoId: kept.id } },
  );
  expect(gone.ok()).toBe(true);
  await page.goto(`${url}/views/${view.id}`);
  await expect(slot(page, "notes")).toContainText(
    "The category “Coffee” was removed.",
  );
  await expect(
    page.getByRole("group", { name: "Category is Coffee (removed)" }),
  ).toBeVisible();
  await page.goto(url + "/views");
  await expect(page.getByText("Something’s missing")).toBeVisible();

  // The server refuses a save: the view goes back to how it was.
  await page.route("**/api/v1/views/*", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 503, json: {} })
      : route.continue(),
  );
  await page.goto(`${url}/views/${view.id}`);
  await page.getByRole("button", { name: "Line", exact: true }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Couldn’t save that change")).toBeVisible();
  await expect(page.getByRole("button", { name: "Bars" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.goto(url + "/views/00000000-0000-7000-8000-000000000000");
  await expect(page.getByText("This view is gone")).toBeVisible();

  await page.route("**/api/v1/analytics", (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await page.goto(url + "/views/new");
  await expect(page.getByText("No answer to that")).toBeVisible({
    timeout: 15_000,
  });
  await page.unroute("**/api/v1/analytics");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(total(page)).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 780 } });
  test("the answer stays in sight while the question changes", async ({
    demo,
    page,
  }) => {
    const url = await demo();
    for (const draft of [
      DRAFTS[0]!,
      DRAFTS[1]!,
      DRAFTS[3]!,
      {
        ...DRAFTS[0]!,
        name: "A name that goes on for longer than a phone is wide",
      },
    ]) {
      await page.goto(url + address(draft));
      await expect(total(page)).toBeVisible();
      await settled(page);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(360);
    }
    await page.getByText("Include excluded items").scrollIntoViewIfNeeded();
    await expect(total(page)).toBeInViewport();
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
      [],
    );
  });
});
