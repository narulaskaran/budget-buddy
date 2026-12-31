import {
  addFromTransaction,
  updateRecurring,
} from "../packages/db/src/recurring.ts";
// The Recurring screen on the demo household, against the API's own answers.
import { AxeBuilder } from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import { formatMoney } from "../apps/web/src/lib/money.ts";
import { expect, test, waitForTransitions } from "./support/app.ts";

const DATE = "2026-03-10";

interface Bill {
  id: string;
  name: string;
  amountCents: number;
  decision: string;
  categoryId: string | null;
  priceChange: { oldAmountCents: number; newAmountCents: number } | null;
  yearlyCostCents: number | null;
  stopped: boolean;
  expectedCreditCents: number | null;
}
interface Due {
  id: string;
  recurringId: string;
  amountCents: number;
  paidCents: number | null;
  status: string;
}
interface Summary {
  upcoming: Due[];
  paid: Due[];
  overdue: Due[];
  stillToComeCents: number;
  yearly: { totalCents: number };
}

async function get<T>(api: APIRequestContext, url: string): Promise<T> {
  const response = await api.get(url);
  expect(response.ok(), url).toBe(true);
  return response.json() as Promise<T>;
}
const bills = async (api: APIRequestContext, base: string) =>
  (await get<{ items: Bill[] }>(api, `${base}/api/v1/recurrings?limit=100`))
    .items;
const suggested = async (api: APIRequestContext, base: string) =>
  (
    await get<{
      items: (Bill & {
        reason: string;
        charges: { amountCents: number }[];
      })[];
    }>(api, `${base}/api/v1/recurrings/suggestions`)
  ).items;
const summary = (api: APIRequestContext, base: string) =>
  get<Summary>(api, `${base}/api/v1/recurrings/summary?month=2026-03`);

const money = (cents: number) => formatMoney(cents, "flow");
const figure = (page: Page, name: string) =>
  page.locator(`[data-figure=${name}] [data-money] > [aria-hidden]`);
const rows = (page: Page) => page.locator("[data-occurrence]");
/** The bill itself: a share of it paid back is a row of its own, a day later. */
const row = (page: Page, name: string) =>
  rows(page).filter({ hasText: name }).first();
// Toasts are dialogs too.
const dialog = (page: Page) => page.locator(".drawer-popup");
const toast = (page: Page, text: string) =>
  page.locator(".toast").filter({ hasText: text });
const undo = (page: Page, text: string) =>
  toast(page, text).getByRole("button", { name: "Undo" }).click();

/** Hero, yearly cost and every timeline amount are the server's. */
async function sameFigures(page: Page, api: APIRequestContext, base: string) {
  const s = await summary(api, base);
  const shown = [...s.paid, ...s.overdue, ...s.upcoming];
  await expect(figure(page, "still-to-come")).toHaveText(
    formatMoney(-s.stillToComeCents, "balance", "auto"),
  );
  await expect(figure(page, "yearly")).toHaveText(
    formatMoney(-s.yearly.totalCents, "balance", "auto"),
  );
  await expect(rows(page)).toHaveCount(shown.length);
  for (const due of shown)
    await expect(
      page.locator(
        `[data-occurrence="${due.id}"] > [data-money] > [aria-hidden]`,
      ),
    ).toHaveText(money(due.paidCents ?? due.amountCents));
}

async function start(page: Page, url: string, path = "/recurring") {
  await page.goto(url + path);
  await expect(page.locator("[data-figure=still-to-come]")).toBeVisible();
}

test("every figure is the API's, on the list and on a bill's page", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({ date: DATE });
  const perBill: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/v1\/recurrings\/[0-9a-f]{8}-/.test(r.url()))
      perBill.push(r.url());
  });
  await start(page, url);
  await sameFigures(page, request, url);
  expect(perBill).toEqual([]);

  const waiting = await suggested(request, url);
  expect(waiting.length).toBeGreaterThan(3);
  await expect(page.locator("[data-suggestion]")).toHaveCount(3);
  await page
    .getByRole("button", { name: `Show ${waiting.length - 3} more` })
    .click();
  for (const s of waiting) {
    const card = page.locator(`[data-suggestion="${s.id}"]`);
    await expect(card).toContainText(s.reason);
    await expect(card.locator("li [data-money] > [aria-hidden]")).toHaveText(
      s.charges.slice(-4).map((c) => money(c.amountCents)),
    );
  }

  const rent = (await bills(request, url)).find(
    (b) => b.name === "Apartment Rent",
  )!;
  await row(page, "Apartment Rent").click();
  await expect(page).toHaveURL(`${url}/recurring/${rent.id}`);
  const change = dialog(page).locator("[data-figure=price-change]");
  await expect(change).toContainText(
    formatMoney(-rent.priceChange!.oldAmountCents, "balance"),
  );
  await expect(change).toContainText(
    formatMoney(-rent.priceChange!.newAmountCents, "balance"),
  );
  await expect(figure(page, "bill-yearly")).toHaveText(
    formatMoney(-rent.yearlyCostCents!, "balance"),
  );
  const detail = await get<{
    charges: {
      transactionId: string;
      accountId: string;
      amountCents: number;
    }[];
  }>(request, `${url}/api/v1/recurrings/${rent.id}`);
  const accounts = (
    await get<{ items: { id: string; displayName: string }[] }>(
      request,
      `${url}/api/v1/accounts?limit=100&includeClosed=true&includeHidden=true`,
    )
  ).items;
  const payers = detail.charges
    .map((c) => accounts.find((a) => a.id === c.accountId)!.displayName)
    .reverse();
  await expect(dialog(page).locator("[data-figure=account]")).toHaveText(
    payers[0]!,
  );
  // The latest charges are all the new price, so there is nothing to compare.
  const bars = dialog(page).locator("[data-charge] [data-mark=track]");
  await expect(bars).toHaveCount(0);
  await dialog(page)
    .getByRole("button", { name: `Show all ${detail.charges.length}` })
    .click();
  await expect(
    dialog(page).locator("[data-charge] [data-money] > [aria-hidden]"),
  ).toHaveText(detail.charges.map((c) => money(c.amountCents)).reverse());
  await expect(bars).toHaveCount(detail.charges.length);
  await expect(dialog(page).locator("[data-charge] [data-account]")).toHaveText(
    payers,
  );

  await waitForTransitions(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
  ).toEqual([]);

  // A charge opens its transaction, and Back returns to the bill.
  await dialog(page).locator("[data-charge] a").first().click();
  await expect(page).toHaveURL(
    `${url}/transactions/${detail.charges.at(-1)!.transactionId}`,
  );
  await expect(dialog(page)).toContainText(payers[0]!);
  await page.goBack();
  await expect(change).toBeVisible();
});

test("by mouse: confirm, dismiss, skip, edit, stop, each with Undo", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({ date: DATE });
  await start(page, url);
  const decision = async (id: string) =>
    (await get<Bill>(request, `${url}/api/v1/recurrings/${id}`)).decision;

  const [first, second] = await suggested(request, url);
  for (const [bill, verb, done] of [
    [first!, "Confirm", "confirmed"],
    [second!, "Dismiss", "dismissed"],
  ] as const) {
    const card = page.locator(`[data-suggestion="${bill.id}"]`);
    await card.getByRole("button", { name: `${verb} ${bill.name}` }).click();
    await expect(card).toHaveCount(0);
    await expect.poll(() => decision(bill.id)).toBe(done);
    await sameFigures(page, request, url);
    await undo(page, `${bill.name} ${done}`);
    await expect(card).toBeVisible();
    await expect.poll(() => decision(bill.id)).toBe("suggested");
  }

  const before = await summary(request, url);
  const loan = row(page, "Student Loan");
  await loan.click();
  await dialog(page)
    .getByRole("button", { name: "Skip this one, Mar 12" })
    .click();
  await expect
    .poll(async () => (await summary(request, url)).stillToComeCents)
    .toBe(before.stillToComeCents + 28500);
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await expect(loan).toHaveCount(0);
  await sameFigures(page, request, url);
  await undo(page, "Skipped Mar 12");
  await expect(loan).toBeVisible();
  await sameFigures(page, request, url);

  const rent = (await bills(request, url)).find(
    (b) => b.name === "Apartment Rent",
  )!;
  await row(page, "Apartment Rent").click();
  const editBill = dialog(page).getByRole("button", {
    name: "Edit",
    exact: true,
  });
  await editBill.click();
  await expect(dialog(page).getByLabel("Name")).toBeFocused();
  await dialog(page).getByLabel("Name").fill("Home rent");
  await dialog(page).getByLabel("Roommate’s expected share").fill("1000.00");
  await dialog(page)
    .getByRole("switch", { name: /only my part/ })
    .click();
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(toast(page, "Home rent saved")).toBeVisible();
  await expect
    .poll(async () => (await bills(request, url)).find((b) => b.id === rent.id))
    .toMatchObject({
      name: "Home rent",
      expectedCreditCents: 100000,
      shareLeftOut: true,
      nextDate: "2026-04-01",
    });
  await expect(
    dialog(page).getByText("which isn’t counted as spending"),
  ).toBeVisible();
  await expect(editBill).toBeFocused();
  await editBill.click();
  await dialog(page).getByLabel("Roommate’s expected share").fill("abc");
  await expect(
    dialog(page).getByRole("button", { name: "Save" }),
  ).toBeDisabled();
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await expect(row(page, "Home rent").first()).toBeVisible();
  await sameFigures(page, request, url);
  await undo(page, "Home rent saved");
  await expect(row(page, "Apartment Rent")).toHaveCount(1);
  await expect(row(page, "Home rent")).toHaveCount(0);
  await sameFigures(page, request, url);

  for (const [name, verb, done] of [
    ["Music Streaming", "Stop", "stopped"],
    ["Phone Carrier", "Dismiss", "dismissed"],
  ] as const) {
    await row(page, name).click();
    await dialog(page).getByRole("button", { name: verb, exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(row(page, name)).toHaveCount(0);
    await expect
      .poll(async () =>
        (await bills(request, url)).some((b) => b.name === name),
      )
      .toBe(false);
    await sameFigures(page, request, url);
    await undo(page, `${name} ${done}`);
    await expect(row(page, name)).toBeVisible();
    await sameFigures(page, request, url);
  }
});

test("adds a bill by hand and from a transaction, and takes each back", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({ date: DATE });
  await start(page, url);
  await page.getByRole("button", { name: "Add bill" }).click();
  const form = dialog(page);
  await form.getByLabel("Name").fill("Window Cleaner");
  await form.getByLabel("Amount").fill("25");
  await form.getByLabel("Next date").fill("2026-03-22");
  await form.getByRole("button", { name: "Add bill" }).click();
  await expect(page).toHaveURL(/\/recurring\/[0-9a-f-]{36}$/);
  await expect(dialog(page)).toContainText("Mar 22, 2026");
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await expect(row(page, "Window Cleaner")).toContainText("Mar 22");
  await sameFigures(page, request, url);
  await undo(page, "Window Cleaner added");
  await expect(row(page, "Window Cleaner")).toHaveCount(0);
  await sameFigures(page, request, url);

  await page.getByRole("button", { name: "Add bill" }).click();
  await dialog(page)
    .getByRole("button", { name: "From a transaction" })
    .click();
  await dialog(page).getByLabel("Find a transaction").fill("Station Bakery");
  await dialog(page)
    .getByRole("list", { name: "Transactions" })
    .getByRole("button")
    .first()
    .click();
  await dialog(page)
    .getByRole("button", { name: "Add Station Bakery" })
    .click();
  await expect(page).toHaveURL(/\/recurring\/[0-9a-f-]{36}$/);
  await expect
    .poll(async () =>
      (await bills(request, url)).some((b) => b.name === "Station Bakery"),
    )
    .toBe(true);
  await undo(page, "Station Bakery added");
  await expect
    .poll(async () =>
      (await bills(request, url)).some(
        (b) => b.name === "Station Bakery" && b.decision === "confirmed",
      ),
    )
    .toBe(false);
});

test("a refused change is put back with a message", async ({ demo, page }) => {
  const url = await demo({ date: DATE });
  await start(page, url);
  await page.route("**/api/v1/recurrings/*/confirm", (route) => route.abort());
  const card = page.locator("[data-suggestion]").first();
  const id = await card.getAttribute("data-suggestion");
  await card.getByRole("button", { name: /^Confirm/ }).click();
  await expect(toast(page, "Couldn’t save that change")).toBeVisible();
  await expect(page.locator(`[data-suggestion="${id}"]`)).toBeVisible();
});

test("by keyboard alone", async ({ demo, page, request }) => {
  const url = await demo({ date: DATE });
  await start(page, url);
  await page.keyboard.press("j");
  await expect(rows(page).first()).toBeFocused();
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toContainText("Charges");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(rows(page).first()).toBeFocused();

  const [first, second] = await suggested(request, url);
  const card = page.locator(`[data-suggestion="${first!.id}"]`);
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(card).toHaveCount(0);
  await expect(page.locator(`[data-suggestion="${second!.id}"]`)).toBeFocused();
  await page.keyboard.press("z");
  await expect(card).toBeVisible();
  await card.focus();
  await page.keyboard.press("d");
  await expect(card).toHaveCount(0);
  await page.keyboard.press("z");
  await expect(card).toBeVisible();

  await page.keyboard.press("n");
  await expect(dialog(page).getByLabel("Name")).toBeVisible();
  await dialog(page).getByLabel("Name").focus();
  await page.keyboard.type("Allotment");
  await dialog(page).getByLabel("Amount").focus();
  await page.keyboard.type("9.50");
  await page.keyboard.press("Enter");
  await expect(toast(page, "Allotment added")).toBeVisible();
});

test("what is still to come is above what is paid", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({ date: DATE });
  await start(page, url);
  const s = await summary(request, url);
  const due = [...s.overdue, ...s.upcoming].map((d) => d.id).sort();
  expect(due.length).toBeGreaterThan(0);
  const upcoming = page.locator("[data-part=due]");
  await expect(upcoming.getByRole("heading")).toContainText(/bill.*deposit/);
  await expect(row(page, "Employer Payroll")).toContainText("Expected");
  await expect(row(page, "Renters Insurance")).toContainText("Due");
  const order = await rows(page).evaluateAll((all) =>
    all.map((el) => el.getAttribute("data-occurrence")!),
  );
  expect(order.slice(0, due.length).sort()).toEqual(due);
});

test("the filter is in the address and says when nothing matches", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({ date: DATE });
  await start(page, url, "/recurring?show=paid");
  const s = await summary(request, url);
  await expect(rows(page)).toHaveCount(s.paid.length);
  await page.getByRole("button", { name: "Upcoming" }).click();
  await expect(page).toHaveURL(/show=due$/);
  await expect(rows(page)).toHaveCount(s.upcoming.length + s.overdue.length);

  const early = await demo({ date: "2026-03-01" });
  await page.route("**/api/v1/recurrings/summary*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), paid: [] },
    });
  });
  await start(page, early, "/recurring?show=paid");
  await expect(page.getByText("Nothing paid yet")).toBeVisible();
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(rows(page).first()).toBeVisible();
});

test("empty, failed and loading states", async ({ demo, page }) => {
  const empty = await demo({ date: DATE, state: "empty" });
  await page.goto(empty + "/recurring");
  await expect(
    page.getByRole("link", { name: "Connect a bank" }),
  ).toBeVisible();

  const none = await demo({
    date: DATE,
    seed: (db) =>
      db.exec("DELETE FROM recurring_occurrences; DELETE FROM recurrings"),
  });
  await page.goto(none + "/recurring");
  await expect(
    page.getByRole("heading", { name: "No bills yet" }),
  ).toBeVisible();

  let fail = true;
  await page.route("**/api/v1/recurrings/summary*", (route) =>
    fail ? route.abort() : route.continue(),
  );
  await page.goto(none + "/recurring");
  await expect(page.getByRole("alert")).toContainText(
    "Couldn’t load your bills",
  );
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);

  // Drawer retry on transient error.
  const withBills = await demo({ date: DATE });
  let failOne = true;
  await page.route("**/api/v1/recurrings/*", (route) => {
    if (
      /\/api\/v1\/recurrings\/[0-9a-f-]{36}$/.test(route.request().url()) &&
      failOne
    )
      return route.abort();
    return route.continue();
  });
  await start(page, withBills);
  await row(page, "Apartment Rent").click();
  await expect(dialog(page).getByRole("alert")).toContainText(
    "Couldn’t load this bill",
  );
  failOne = false;
  await dialog(page).getByRole("button", { name: "Try again" }).click();
  await expect(dialog(page)).toContainText("Charges");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true });
  test("the answer is first, nothing scrolls sideways, a bill opens", async ({
    demo,
    page,
    request,
  }) => {
    const url = await demo({ date: DATE });
    await start(page, url);
    await sameFigures(page, request, url);
    await expect(page.locator("[data-figure=still-to-come]")).toBeInViewport();
    const fits = () =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    expect(await fits()).toBe(true);
    for (const button of await page
      .locator("main button:visible, main a:visible")
      .all())
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    await page.getByRole("link", { name: /Review .* possible repeats/ }).tap();
    await expect(page.locator("[data-suggestion]").first()).toBeInViewport();
    const card = page.locator("[data-suggestion]").first();
    const id = await card.getAttribute("data-suggestion");
    await card.getByRole("button", { name: /^Confirm/ }).tap();
    await expect(page.locator(`[data-suggestion="${id}"]`)).toHaveCount(0);
    await undo(page, "confirmed");
    await expect(page.locator(`[data-suggestion="${id}"]`)).toBeVisible();
    await row(page, "Apartment Rent").tap();
    await expect(dialog(page)).toContainText("Charges");
    expect(await fits()).toBe(true);
  });
});

test("match a late roommate payment from Details and undo it", async ({
  demo,
  page,
  request,
}) => {
  let payment = "";
  const url = await demo({
    date: DATE,
    state: "empty",
    seed(db) {
      const account = db
        .prepare(
          "INSERT INTO accounts(kind,name) VALUES('checking','Household') RETURNING id",
        )
        .pluck()
        .get();
      const add = db
        .prepare(
          "INSERT INTO transactions(account_id,date,amount_cents,merchant,description,user_type) VALUES(?,?,?,?,'Payment','regular') RETURNING id",
        )
        .pluck();
      const charge = add.get(
        account,
        "2026-03-01",
        -200000,
        "Housing",
      ) as string;
      const bill = addFromTransaction(db, charge, DATE)!;
      updateRecurring(db, bill.id, { expectedCreditCents: 100000 }, DATE);
      payment = add.get(account, "2026-03-09", 100000, "Roommate") as string;
    },
  });
  const before = await summary(request, url);
  expect(before.overdue).toHaveLength(1);
  await page.goto(url + "/transactions/" + payment);
  await page
    .getByRole("button", { name: "Match recurring transaction" })
    .click();
  await expect(dialog(page)).toContainText("Roommate’s share");
  await dialog(page)
    .getByRole("button", { name: "Match", exact: true })
    .click();
  await expect(dialog(page)).toContainText("Recurring bill, due");
  const after = await summary(request, url);
  expect(after.overdue).toHaveLength(0);
  expect(after.stillToComeCents).toBe(0);
  expect(after.paid.map((o) => o.id)).toContain(before.overdue[0]!.id);
  await undo(page, "Housing matched");
  await expect
    .poll(async () => (await summary(request, url)).overdue)
    .toEqual(before.overdue);
});
