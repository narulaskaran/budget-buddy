// Dashboards on the demo household: every figure against the API's own answer,
// and every way of arranging them against what the server kept.
import { readFile } from "node:fs/promises";
import { AxeBuilder } from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import { formatMoney } from "../apps/web/src/lib/money.ts";
import {
  linesOf,
  toCsv,
  type Result,
  type SavedView,
} from "../apps/web/src/screens/views/words.ts";
import type { Dashboard } from "../apps/web/src/screens/dashboards/words.ts";
import { expect, settled, test } from "./support/app.ts";

const get = async (api: APIRequestContext, url: string) =>
  (await (await api.get(url)).json()).items;
const dashboards = (api: APIRequestContext, base: string) =>
  get(api, base + "/api/v1/dashboards") as Promise<Dashboard[]>;
const views = (api: APIRequestContext, base: string) =>
  get(api, base + "/api/v1/views") as Promise<SavedView[]>;
/** The first dashboard as "name size, name size", the way the server has it. */
async function kept(api: APIRequestContext, base: string) {
  const names = new Map((await views(api, base)).map((v) => [v.id, v.name]));
  const [first] = await dashboards(api, base);
  return first!.widgets.map((w) => `${names.get(w.viewId)}: ${w.size}`);
}
const shown = (page: Page) =>
  page
    .locator("[data-widget]")
    .evaluateAll((cards) =>
      cards.map(
        (li) =>
          `${li.querySelector("h2")!.textContent}: ${(li as HTMLElement).dataset.size}`,
      ),
    );
const card = (page: Page, name: string) =>
  page.getByRole("group", { name, exact: true });
const total = (page: Page, name: string) =>
  card(page, name)
    .locator("[data-slot=total] [data-money] > [aria-hidden]")
    .first();
/** Every card has glided to its place. */
const still = (page: Page) =>
  expect
    .poll(() =>
      page
        .locator("[data-widget]")
        .evaluateAll((cards) =>
          cards.every(
            (li) =>
              !li.getAnimations().length &&
              !(li as HTMLElement).style.transform,
          ),
        ),
    )
    .toBe(true);
const START = [
  "Spent this month: small",
  "A usual month: small",
  "Kept this year: small",
  "Spending by month: large",
  "Where this month went: small",
  "Biggest merchants this year: medium",
  "Last three months against the three before: medium",
];

async function figuresMatch(
  page: Page,
  api: APIRequestContext,
  url: string,
  range?: { from: string; to: string },
) {
  for (const { name, show, query } of await views(api, url)) {
    const response = await api.post(`${url}/api/v1/analytics`, {
      headers: { origin: url },
      data: { kind: "query", ...query, ...(range && { range }) },
    });
    const result = (await response.json()) as Result;
    await expect(total(page, name)).toHaveText(
      formatMoney(result.total, "balance", "auto"),
    );
    const answer = card(page, name).locator("[data-slot=answer]");
    if (show === "bars")
      await answer.getByRole("button", { name: "Show as table" }).click();
    if (show !== "figure")
      for (const line of show === "table"
        ? linesOf(result, show)
        : result.groups.flatMap((g) => g.groups?.filter((s) => s.value) ?? g))
        await expect(answer.locator("tbody")).toContainText(
          formatMoney(line.value),
        );
    if (result.previousTotal !== undefined)
      await expect(answer.locator("[data-slot=change]")).toContainText(
        formatMoney(Math.abs(result.total - result.previousTotal)),
      );
  }
}

test("every figure is the API's, with each view's dates and with shared ones", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.goto(url + "/dashboards");
  await expect(
    page.getByRole("heading", { name: "At a glance" }),
  ).toBeVisible();
  expect(await shown(page)).toEqual(START);
  await figuresMatch(page, request, url);

  await page.getByRole("button", { name: "Each view’s dates" }).click();
  await page.getByRole("button", { name: "Last month" }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/dates=1-month-last/);
  const strip = page.locator("[data-slot=shared-dates]");
  await expect(strip).toContainText("Every view shows Last month");
  await page.reload();
  await expect(
    page.locator("[data-slot=total]", { hasText: "Feb 1 – Feb 28, 2026" }),
  ).toHaveCount(START.length);
  await figuresMatch(page, request, url, {
    from: "2026-02-01",
    to: "2026-02-28",
  });
  await strip.getByRole("button", { name: "Use their own dates" }).click();
  await expect(strip).toHaveCount(0);
  await expect(total(page, "Spent this month")).toBeVisible();
  await expect(page).toHaveURL(/\/dashboards$/);
});

test("dragging moves a view and pulling its edge widens it, each one Undo", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.goto(url + "/dashboards");
  await expect(total(page, START[6]!.split(":")[0]!)).toBeVisible();
  await settled(page);
  const grip = async (name: string) => {
    const box = (await card(page, name)
      .getByRole("button", { name: /^Move / })
      .boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  // Past two cards of another size, and held there: it must not flicker back.
  const from = await grip("Spent this month");
  const to = await grip("Spending by month");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x + 200, to.y + 60, { steps: 12 });
  const after = [START[1], START[2], START[3], START[0], ...START.slice(4)];
  await expect.poll(() => shown(page)).toEqual(after);
  await page.waitForTimeout(300);
  await page.mouse.move(to.x + 206, to.y + 64, { steps: 3 });
  expect(await shown(page)).toEqual(after);
  expect(await kept(request, url)).toEqual(START);
  await page.mouse.up();
  await expect.poll(() => kept(request, url)).toEqual(after);
  await expect(page.getByText("View moved")).toBeVisible();
  await still(page);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(() => kept(request, url)).toEqual(START);
  await expect.poll(() => shown(page)).toEqual(START);

  // Escape puts it back.
  await still(page);
  const again = await grip("Spent this month");
  const past = await grip("Spending by month");
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await page.mouse.move(past.x + 200, past.y + 60, { steps: 12 });
  await expect.poll(() => shown(page)).toEqual(after);
  await page.keyboard.press("Escape");
  await expect.poll(() => shown(page)).toEqual(START);
  await page.mouse.up();
  expect(await kept(request, url)).toEqual(START);

  await still(page);
  const edge = page.getByRole("button", { name: /^Width of Kept this year/ });
  const box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 12 - 40, box.y + 40);
  await page.mouse.up();
  expect(await kept(request, url)).toEqual(START);
  const first = page.getByRole("button", { name: /^Width of Spent this/ });
  const at = (await first.boundingBox())!;
  await page.mouse.move(at.x + 12, at.y + 40);
  await page.mouse.down();
  await page.mouse.move(at.x + 12 + 150, at.y + 40, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => (await kept(request, url))[0])
    .toBe("Spent this month: large");
});

test("the keyboard alone moves, sizes, pins and takes off", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await page.goto(url + "/dashboards");
  const move = page.getByRole("button", { name: /^Move Kept this year/ });
  await move.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(move).toBeFocused();
  await expect(page.getByText("Kept this year is now 1 of 7.")).toBeAttached();
  const order = [START[2], START[0], START[1], ...START.slice(3)];
  await expect.poll(() => kept(request, url)).toEqual(order);

  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const edge = page.getByRole("button", { name: /^Width of Kept this year/ });
  await expect(edge).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(edge).toHaveAccessibleName(/two thirds/);
  await expect
    .poll(async () => (await kept(request, url))[0])
    .toBe("Kept this year: large");

  await page.getByRole("button", { name: "More for A usual month" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.type("Take");
  await page.keyboard.press("Enter");
  await expect(card(page, "A usual month")).toHaveCount(0);
  await expect.poll(async () => (await kept(request, url)).length).toBe(6);
  await page.getByRole("button", { name: "Add view" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.type("A usual");
  await page.keyboard.press("Enter");
  await expect(total(page, "A usual month")).toBeVisible();
  // Moved before the server has named it, or after: the same.
  await page.getByRole("button", { name: /^Move A usual month/ }).focus();
  await page.keyboard.press("ArrowUp");
  await expect
    .poll(async () => (await kept(request, url)).slice(-2))
    .toEqual(["A usual month: small", START[6]]);
});

test("dashboards are made, named, pinned to, deleted and brought back", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const more = async (item: string) => {
    await page.getByRole("button", { name: "More for this dashboard" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  const names = async () => (await dashboards(request, url)).map((d) => d.name);
  await page.goto(url + "/dashboards");
  await more("Add dashboard");
  await page.getByRole("textbox", { name: "Name" }).fill("Trips");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "Trips" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByText("Nothing pinned here yet")).toBeVisible();
  await page.getByRole("button", { name: "Add view" }).click();
  await page.getByRole("menuitem", { name: "Spending by month" }).click();
  await expect(total(page, "Spending by month")).toBeVisible();
  await more("Rename");
  await page.getByRole("textbox", { name: "Name" }).fill("Holidays");
  await page.getByRole("button", { name: "Rename" }).click();
  await expect(page.getByRole("link", { name: "Holidays" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect.poll(names).toEqual(["At a glance", "Holidays"]);

  // From the view itself.
  await card(page, "Spending by month")
    .getByRole("link", { name: "Spending by month" })
    .click();
  await page.getByRole("button", { name: "More for this view" }).click();
  await page.getByRole("menuitem", { name: "Pin to a dashboard" }).click();
  await page.getByRole("menuitem", { name: "At a glance" }).click();
  await expect.poll(async () => (await kept(request, url)).length).toBe(8);

  await page.goto(url + "/dashboards");
  await page
    .getByRole("navigation", { name: "Dashboards" })
    .getByRole("link", { name: "At a glance" })
    .click();
  await more("Delete dashboard");
  await expect(page.getByRole("heading", { name: "Holidays" })).toBeVisible();
  await expect.poll(names).toEqual(["Holidays"]);
  expect(await views(request, url)).toHaveLength(7);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(names).toEqual(["At a glance", "Holidays"]);
  expect(await kept(request, url)).toHaveLength(8);

  await more("Delete dashboard");
  await expect(page.getByRole("heading", { name: "Holidays" })).toBeVisible();
  await more("Delete dashboard");
  await expect(
    page.getByText("Pin the questions you keep asking"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Start with a ready-made one" })
    .click();
  await expect(total(page, "Spent this month")).toBeVisible();
  await expect.poll(() => kept(request, url)).toEqual(START);
});

test("a view that fails leaves the others alone, and each can be exported", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  let failing = true;
  await page.route("**/api/v1/analytics", (route) =>
    failing && route.request().postDataJSON().measure === "net"
      ? route.fulfill({ status: 503, json: {} })
      : route.continue(),
  );
  await page.goto(url + "/dashboards");
  const broken = card(page, "Kept this year");
  await expect(broken.getByText("No answer from this one")).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.locator("[data-slot=total]")).toHaveCount(6);
  failing = false;
  await broken.getByRole("button", { name: "Try again" }).click();
  await expect(total(page, "Kept this year")).toBeVisible();

  const view = (await views(request, url)).find(
    (v) => v.name === "Spending by month",
  )!;
  const result = (await (
    await request.post(url + "/api/v1/analytics", {
      headers: { origin: url },
      data: { kind: "query", ...view.query },
    })
  ).json()) as Result;
  const save = async (item: string) => {
    await page
      .getByRole("button", { name: "More for Spending by month" })
      .click();
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: item }).click(),
    ]);
    return readFile(await file.path());
  };
  expect((await save("Figures as CSV")).toString("utf8")).toBe(
    toCsv(result, view.show),
  );
  const picture = await save("Picture as PNG");
  expect(picture.subarray(1, 4).toString()).toBe("PNG");
  expect(picture.length).toBeGreaterThan(20_000);

  // The server refuses a change: it goes back, and says so.
  await page.route("**/api/v1/dashboards/*", (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await page.getByRole("button", { name: /^Move Kept this year/ }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByText("Couldn’t save that change")).toBeVisible();
  await expect.poll(() => shown(page)).toEqual(START);
  await page.goto(url + "/dashboards/00000000-0000-7000-8000-000000000000");
  await expect(page.getByText("This dashboard is gone")).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 780 } });
  test("one column, put in order from a sheet", async ({
    demo,
    page,
    request,
  }) => {
    const url = await demo();
    await page.goto(url + "/dashboards?dates=1-year-today");
    await expect(total(page, START[6]!.split(":")[0]!)).toBeVisible();
    await settled(page);
    const lefts = await page
      .locator("[data-widget]")
      .evaluateAll((cards) => [
        ...new Set(cards.map((li) => li.getBoundingClientRect().left)),
      ]);
    expect(lefts).toHaveLength(1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(360);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
      [],
    );
    await page.getByRole("button", { name: "More for this dashboard" }).click();
    await page.getByRole("menuitem", { name: "Put in order" }).click();
    await page.getByRole("button", { name: /^Move A usual month/ }).focus();
    await page.keyboard.press("ArrowUp");
    await expect
      .poll(async () => (await kept(request, url))[0])
      .toBe("A usual month: small");
  });
});
