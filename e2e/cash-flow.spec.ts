// Cash flow on the demo household, against the analytics API's own answers.
import { AxeBuilder } from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import { formatMoney } from "../apps/web/src/lib/money.ts";
import { expect, settled, test } from "./support/app.ts";

interface Flow {
  incomeCents: number;
  spendingCents: number;
  leftCents: number;
  previous: { incomeCents: number; spendingCents: number };
  nodes: { id: string; kind: string; label: string; cents: number }[];
  unpaired: { outCents: number; inCents: number };
}
interface Grouped {
  groups: {
    key: string | null;
    label: string;
    value: number;
    groups: { key: string | null; value: number }[];
  }[];
}

const auto = (cents: number) => formatMoney(cents, "balance", "auto");
const slot = (page: Page, name: string) => page.locator(`[data-slot=${name}]`);
const YEAR = { from: "2025-04-01", to: "2026-03-18" };

async function ask<T>(api: APIRequestContext, base: string, data: object) {
  const response = await api.post(`${base}/api/v1/analytics`, {
    data,
    headers: { origin: base },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as T;
}

/** The headline, the comparison and every flow are what the server says. */
async function sameFigures(
  page: Page,
  api: APIRequestContext,
  base: string,
  scope: object,
) {
  const flow = await ask<Flow>(api, base, {
    kind: "cash-flow",
    compare: "previous-period",
    ...scope,
  });
  const shown = (name: string) =>
    slot(page, name).locator("[data-money] > [aria-hidden]").first();
  await expect(shown("left")).toHaveText(auto(Math.abs(flow.leftCents)));
  await expect(shown("income")).toHaveText(auto(flow.incomeCents));
  await expect(shown("spending")).toHaveText(auto(flow.spendingCents));
  const { previous } = flow;
  const change =
    flow.leftCents - (previous.incomeCents - previous.spendingCents);
  await expect(slot(page, "left")).toContainText(
    `${formatMoney(Math.abs(change))} ${change > 0 ? "better" : "worse"} than`,
  );
  await expect(slot(page, "income")).toContainText(
    auto(Math.abs(flow.incomeCents - previous.incomeCents)),
  );
  await expect(slot(page, "spending")).toContainText(
    auto(Math.abs(flow.spendingCents - previous.spendingCents)),
  );
  for (const cents of Object.values(flow.unpaired))
    if (cents)
      await expect(slot(page, "notes")).toContainText(formatMoney(cents));
  // A phone has only the list; elsewhere it is a press away.
  const list = page.getByRole("button", { name: "List", exact: true });
  if (await list.isVisible()) await list.click();
  const rows = page.locator("[data-flow]");
  const nodes = flow.nodes.filter((n) => n.kind !== "total");
  await expect(rows).toHaveCount(nodes.length);
  for (const node of nodes) {
    const row = page.locator(`[data-flow="${node.id}"]`);
    await expect(row.locator("[data-money] > [aria-hidden]")).toHaveText(
      formatMoney(node.cents),
    );
  }
  return flow;
}

test("every figure is the API's, for this month and for a year", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.goto(url + "/cash-flow");
  await sameFigures(page, request, url, {
    range: { from: "2026-03-01", to: "2026-03-18" },
  });
  await expect(slot(page, "left")).toContainText("Feb 1 – Feb 18");

  const query = new URLSearchParams({ ...YEAR, date: "budget", excluded: "1" });
  await page.goto(`${url}/cash-flow?${query.toString()}`);
  await sameFigures(page, request, url, {
    range: YEAR,
    date: "budget",
    includeExcluded: true,
  });
  const months = await ask<Grouped>(request, url, {
    kind: "query",
    measure: "net",
    groupBy: ["month", "type"],
    range: YEAR,
    date: "budget",
    includeExcluded: true,
  });
  const chart = page.getByRole("region", { name: "Income and spending" });
  await chart.getByRole("button", { name: "Show as table" }).click();
  await expect(chart.locator("tbody tr td:nth-child(2)")).toHaveText(
    months.groups.map((m) =>
      formatMoney(m.groups.find((t) => t.key === "income")?.value ?? 0),
    ),
  );
  await expect(chart.locator("tbody tr td:nth-child(3)")).toHaveText(
    months.groups.map((m) =>
      formatMoney(0 - (m.groups.find((t) => t.key === "regular")?.value ?? 0)),
    ),
  );
});

test("each part opens exactly the transactions behind it", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const search = new URLSearchParams({ ...YEAR, date: "budget" });
  await page.goto(`${url}/cash-flow?${search.toString()}`);
  const flow = await sameFigures(page, request, url, {
    range: YEAR,
    date: "budget",
  });
  for (const node of flow.nodes) {
    if (node.kind === "total") continue;
    const link = page.locator(`[data-flow="${node.id}"] a`);
    const query = (await link.getAttribute("href"))!.split("?")[1]!;
    const totals = (await (
      await request.get(`${url}/api/v1/transactions/totals?${query}`)
    ).json()) as { netCents: number };
    const cents =
      node.kind === "income" || node.kind === "left"
        ? totals.netCents
        : -totals.netCents;
    expect([node.label, cents]).toEqual([node.label, node.cents]);
  }

  // By keyboard from the list, with the scope written on the ledger.
  const rent = flow.nodes.find((n) => n.label === "Rent")!;
  await page.locator(`[data-flow="${rent.id}"] a`).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/transactions\?/);
  await expect(page).toHaveURL(/date=budget/);
  await expect(
    page.getByRole("group", { name: "Status is By budget date" }),
  ).toBeVisible();
  await page.goBack();

  // By mouse from the picture: the flow into a category opens that category.
  const name = page
    .locator("[data-kind=sankey] svg text")
    .filter({ hasText: "Groceries" })
    .first();
  const groceries = flow.nodes.find((n) => n.label === "Groceries")!;
  // The picture takes a click once it has been drawn in.
  await expect(async () => {
    await name.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const box = (await name.boundingBox())!;
    await page.mouse.click(box.x - 11, box.y + box.height / 2);
    await expect(page).toHaveURL(
      new RegExp(`/transactions\\?.*categories=${groceries.id.split(":")[1]}`),
      { timeout: 500 },
    );
  }).toPass();
});

test("dates, switches and categories live in the address", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.goto(url + "/cash-flow");
  await page.getByRole("button", { name: /Mar 1 – Mar 18/ }).click();
  await page.getByRole("button", { name: "Last month" }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/from=2026-02-01&to=2026-02-28/);
  await page.getByRole("switch", { name: /Use budget dates/ }).click();
  await expect(page).toHaveURL(/date=budget/);
  await page.getByRole("switch", { name: /Include excluded/ }).focus();
  await page.keyboard.press("Space");
  await expect(page).toHaveURL(/excluded=1/);
  await sameFigures(page, request, url, {
    range: { from: "2026-02-01", to: "2026-02-28" },
    date: "budget",
    includeExcluded: true,
  });
  await expect(slot(page, "left")).toContainText("than January");

  const trends = page.getByRole("region", { name: "Category trends" });
  const picked = trends.getByRole("checkbox", { checked: true });
  await expect(picked).toHaveCount(5);
  await trends.getByRole("checkbox", { name: "Rent" }).click();
  await expect(picked).toHaveCount(4);
  await expect(page).toHaveURL(/trend=/);
  await page.reload();
  await expect(picked).toHaveCount(4);
  await trends.getByRole("button", { name: /Show all/ }).click();
  // Eight lines are the most a chart can keep apart.
  while ((await picked.count()) < 8)
    await trends.getByRole("checkbox", { checked: false }).first().click();
  await expect(
    trends.getByRole("checkbox", { checked: false }).first(),
  ).toBeDisabled();

  const spent = await ask<Grouped>(request, url, {
    kind: "query",
    measure: "spending",
    groupBy: ["category", "month"],
    range: { from: "2025-09-01", to: "2026-02-28" },
    date: "budget",
    includeExcluded: true,
  });
  await trends.getByRole("button", { name: "Show as table" }).click();
  const headings = await trends.locator("thead th").allTextContents();
  expect(headings).toHaveLength(9);
  for (const [at, name] of headings.entries())
    if (at)
      await expect(
        trends.locator(`tbody tr td:nth-child(${at + 1})`),
      ).toHaveText(
        spent.groups
          .find((g) => g.label === name)!
          .groups.map((m) => formatMoney(m.value)),
      );
  // The dates were a step; the switches were not.
  await page.goBack();
  await expect(page).toHaveURL(/\/cash-flow$/);
});

test("a day without money, a new household, a refusal and a slow answer", async ({
  demo,
  page,
}) => {
  const url = await demo();
  await page.goto(url + "/cash-flow?from=2001-01-01&to=2001-01-01");
  await expect(page.getByText("No money moved in these dates")).toBeVisible();
  await page.getByRole("button", { name: "See last month" }).click();
  await expect(slot(page, "flows")).toBeVisible();
  // Dates nobody can mean are this month.
  await page.goto(url + "/cash-flow?from=2026-02-31&to=x");
  await expect(
    page.getByRole("button", { name: /Mar 1 – Mar 18/ }),
  ).toBeVisible();
  // Before the ledger starts there is nothing to compare.
  await page.goto(url + "/cash-flow?from=2010-01-01&to=2026-03-18");
  await expect(slot(page, "left")).toContainText("nothing earlier to compare");

  await page.route("**/api/v1/analytics", (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await page.goto(url + "/cash-flow");
  await expect(page.getByText("Couldn’t load your cash flow")).toBeVisible({
    timeout: 15_000,
  });
  await page.unroute("**/api/v1/analytics");
  await page.route("**/api/v1/analytics", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(slot(page, "flows")).toBeVisible();

  const fresh = await demo({ state: "empty" });
  await page.goto(fresh + "/cash-flow");
  await expect(page.getByText("Follow the money")).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 780 } });
  test("the flows are a list that fits, and every figure is the API's", async ({
    demo,
    page,
    request,
  }) => {
    const url = await demo();
    const query = new URLSearchParams(YEAR);
    await page.goto(`${url}/cash-flow?${query.toString()}`);
    await sameFigures(page, request, url, { range: YEAR });
    await expect(page.locator("[data-kind=sankey]")).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(360);
    await settled(page);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
      [],
    );
    await page.locator("[data-flow] a").filter({ hasText: "Rent" }).tap();
    await expect(page).toHaveURL(/\/transactions\?/);
  });
});
