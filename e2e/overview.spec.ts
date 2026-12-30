// Overview on the demo household, against the API's own answers and the worked
// examples of SPEC section 5.
import { AxeBuilder } from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import { paceOn } from "../apps/web/src/charts/pace-chart.tsx";
import { formatMoney } from "../apps/web/src/lib/money.ts";
import { retype } from "../packages/db/src/typing.ts";
import { loadFull } from "../packages/db/test/load-facts.ts";
import { specScenarios } from "../packages/domain/src/fixtures/index.ts";
import { expect, settled, test } from "./support/app.ts";

interface Overview {
  summary: {
    mode: string;
    netSpendCents: number;
    day: number;
    daysInMonth: number;
    budgetCents: number;
    freeToSpendCents: number | null;
    recurringPaidCents: number;
    recurringExpectedCents: number;
    nonRecurringSpendCents: number;
    spentToDateCents: number;
    paceCeilingCents: number | null;
    averageCents: number | null;
    averagePaceCents: number | null;
    unansweredOutCents: number;
    unansweredInCents: number;
  };
  pace: { spentCents: number | null; ceilingCents: number | null }[];
  projection: { totalCents: number; months: string[] } | null;
  reviewCount: number;
  review: { id: string; amountCents: number; question: string | null }[];
  budgets: {
    categoryId: string;
    name: string;
    netSpendCents: number;
    effectiveCents: number;
  }[];
  bills: { recurringId: string; name: string; amountCents: number }[];
  net: { incomeCents: number; spendingCents: number; netCents: number };
  unusual: { why: string }[];
}

const slot = (page: Page, name: string) => page.locator(`[data-slot=${name}]`);
const money = (page: Page, name: string) =>
  slot(page, name).locator("[data-money] > [aria-hidden]");
const auto = (cents: number) => formatMoney(cents, "balance", "auto");
const toast = (page: Page, text: string) =>
  page.locator(".toast").filter({ hasText: text });

async function read(api: APIRequestContext, base: string): Promise<Overview> {
  const response = await api.get(`${base}/api/v1/overview`);
  expect(response.ok()).toBe(true);
  return response.json() as Promise<Overview>;
}

async function start(page: Page, url: string) {
  await page.goto(url + "/");
  await expect(
    slot(page, "free").locator("[data-money]").first(),
  ).toBeVisible();
}

/** Everything drawn is what the server says. */
async function sameFigures(page: Page, api: APIRequestContext, base: string) {
  const o = await read(api, base);
  const s = o.summary;
  await expect(money(page, "free")).toHaveText(
    s.freeToSpendCents === null
      ? [
          auto(s.spentToDateCents),
          ...(s.averageCents === null
            ? []
            : [auto(s.averagePaceCents!), auto(s.averageCents)]),
        ]
      : [
          auto(Math.abs(s.freeToSpendCents)),
          auto(s.budgetCents),
          auto(Math.abs(s.netSpendCents)),
          // Bills to come less paybacks expected, only when something is open.
          ...(s.recurringExpectedCents
            ? [auto(Math.abs(s.recurringExpectedCents))]
            : []),
        ],
  );
  const pace = s.paceCeilingCents ?? s.averagePaceCents;
  const gap = pace === null ? 0 : Math.abs(s.spentToDateCents - pace);
  if (gap) await expect(slot(page, "pace")).toContainText(formatMoney(gap));
  for (const cents of [s.unansweredOutCents, s.unansweredInCents])
    if (cents)
      await expect(slot(page, "notes")).toContainText(formatMoney(cents));
  await expect(money(page, "review")).toHaveText(
    // A phone asks two at a time, so that the budgets stay in reach.
    o.review
      .slice(0, page.viewportSize()!.width < 768 ? 2 : 4)
      .map((r) => formatMoney(r.amountCents, "flow")),
  );
  if (o.budgets.length)
    await expect(money(page, "budgets")).toHaveText(
      o.budgets
        .slice(0, 4)
        .flatMap((b) => [formatMoney(b.netSpendCents), auto(b.effectiveCents)]),
    );
  await expect(money(page, "upcoming")).toHaveText(
    o.bills.slice(0, 5).map((b) => formatMoney(b.amountCents, "flow")),
  );
  await expect(money(page, "flow")).toHaveText([
    formatMoney(o.net.incomeCents),
    formatMoney(o.net.spendingCents),
    formatMoney(o.net.netCents, "delta", "auto"),
  ]);
  if (o.unusual.length)
    await expect(slot(page, "unusual").locator("li a")).toHaveText(
      o.unusual.map((u) => u.why),
    );
  return o;
}

test("every figure is the API's, from one request, and the chart is the server's pace", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const asked: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/v1/")) asked.push(new URL(r.url()).pathname);
  });
  await start(page, url);
  // The shell asks for the status by itself.
  expect(asked.filter((path) => path !== "/api/v1/status")).toEqual([
    "/api/v1/overview",
  ]);
  const o = await sameFigures(page, request, url);
  expect(o.unusual.length).toBeGreaterThan(0);
  expect(o.bills.length).toBeGreaterThan(0);

  // The dotted line ends where the server says the month is heading.
  const estimate = slot(page, "pace").locator("summary");
  await expect(estimate).toContainText(
    `Mar 31 estimate ${auto(o.projection!.totalCents)}`,
  );
  await estimate.click();
  await expect(slot(page, "pace").locator("[data-projection]")).toBeVisible();
  await expect(slot(page, "pace").locator("[data-projection]")).toHaveText(
    `Dotted: heading for ${auto(o.projection!.totalCents)} by Mar 31, if the days left go like December to February.`,
  );

  await page.getByRole("button", { name: "Show as table" }).click();
  await expect(slot(page, "pace").locator("tbody tr")).toHaveText(
    o.pace.flatMap((day, i) =>
      day.spentCents === null
        ? []
        : [
            `Mar ${i + 1}${formatMoney(day.spentCents)}${formatMoney(day.ceilingCents!)}`,
          ],
    ),
  );
  expect(o.pace.at(-1)!.ceilingCents).toBe(
    paceOn(o.pace.at(-1)!.ceilingCents!, 31, 31),
  );
  await settled(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("each part leads to its screen with its filters", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await start(page, url);
  const o = await read(request, url);
  const month = "from=2026-03-01&to=2026-03-31";
  const go = async (
    link: ReturnType<Page["locator"]>,
    path: string | RegExp,
    heading: string,
  ) => {
    await link.click();
    await expect(page).toHaveURL(typeof path === "string" ? url + path : path);
    // Under a drawer the heading is there but hidden from the tree.
    await expect(page.locator("h1", { hasText: heading })).toBeAttached();
    await page.goto(url + "/");
  };
  const link = (name: string, within = page.locator("main")) =>
    within.getByRole("link", { name, exact: true });
  await go(link("budgeted"), "/budgets", "Budgets");
  await go(link("still to come"), "/recurring", "Recurring");
  await go(
    link("spent"),
    `/transactions?${month}&types=regular`,
    "Transactions",
  );
  await go(
    link("Review all transactions"),
    "/transactions?needsReview=1",
    "Transactions",
  );
  await go(link("See all cash flow"), "/cash-flow", "Cash flow");
  const [budget] = o.budgets;
  await go(
    link(`See ${budget!.name} this month`),
    `/transactions?${month}&categories=${budget!.categoryId}`,
    "Transactions",
  );
  const [bill] = o.bills;
  await go(
    link(bill!.name, slot(page, "upcoming")),
    `/recurring/${bill!.recurringId}`,
    "Recurring",
  );
  await go(
    slot(page, "unusual").getByRole("link").first(),
    /\/(transactions|recurring)/,
    "Transactions",
  );
});

test("over budget, the card adds what is expected back and says how long is left", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({
    seed: (db) =>
      db.exec(`INSERT INTO recurring_occurrences(recurring_id,due_date,amount_cents)
        SELECT id,'2026-03-25',40000 FROM recurrings
        WHERE merchant LIKE '%Rent%' AND deleted_at IS NULL LIMIT 1;
        UPDATE budget_baselines SET amount_cents=amount_cents/2`),
  });
  await start(page, url);
  const { summary: s } = await sameFigures(page, request, url);
  expect(s.freeToSpendCents).toBeLessThan(0);
  expect(s.recurringExpectedCents).toBeLessThan(0);
  await expect(slot(page, "free")).toContainText("14 days left in March.");
  await expect(slot(page, "free")).toContainText(
    /\+\$[\d.,$]+expected back|expected back\+\$/,
  );
});

test("a question is answered in place by keyboard, moves the number, and can be undone", async ({
  demo,
  page,
  request,
}) => {
  // The demo's open questions are all from earlier months.
  const url = await demo({
    seed: (db) =>
      db
        .prepare(
          "UPDATE transactions SET date='2026-03-13' WHERE date='2026-02-13' AND amount_cents=7800",
        )
        .run(),
  });
  await start(page, url);
  const before = await sameFigures(page, request, url);
  const first = before.review[0]!;
  expect(first.question).not.toBeNull();
  const row = page.locator(`[data-review="${first.id}"]`);
  await row.focus();
  await page.keyboard.press("s");
  await expect(row).toHaveCount(0);
  await expect(
    page.getByText(`To review · ${before.reviewCount - 1}`),
  ).toBeVisible();
  // Focus moves on to the next row.
  await expect(
    page.locator(`[data-review="${before.review[1]!.id}"]`),
  ).toBeFocused();
  await expect
    .poll(async () => (await read(request, url)).reviewCount)
    .toBe(before.reviewCount - 1);
  const after = await sameFigures(page, request, url);
  expect(after.summary.netSpendCents).not.toBe(before.summary.netSpendCents);

  await toast(page, "Counted as money from someone else")
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(row).toBeVisible();
  await expect
    .poll(async () => (await read(request, url)).summary)
    .toEqual(before.summary);
  await sameFigures(page, request, url);
});

test("transfers not counted can be found and answered after being marked reviewed", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({
    seed: (db) => db.prepare("UPDATE transactions SET reviewed=1").run(),
  });
  await start(page, url);
  const { summary, reviewCount } = await read(request, url);
  expect(reviewCount).toBe(0);
  const cents = summary.unansweredOutCents + summary.unansweredInCents;
  expect(cents).toBeGreaterThan(0);
  await slot(page, "notes")
    .locator("p", { hasText: "Possible transfers · All months" })
    .getByRole("link")
    .click();
  await expect(page).toHaveURL(url + "/transactions?unanswered=1");
  const rows = page.locator("[data-txn]");
  const total = await request.get(
    `${url}/api/v1/transactions/totals?unanswered=1`,
  );
  const { count } = (await total.json()) as { count: number };
  expect(count).toBeGreaterThan(0);
  await expect(rows).toHaveCount(count);
  for (let left = count; left > 0; left--) {
    await rows.first().getByRole("button").first().click();
    const drawer = page.getByRole("dialog");
    await drawer.getByRole("button", { name: "Own account" }).click();
    await expect(
      drawer.getByRole("button", { name: "Own account" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(rows).toHaveCount(left - 1);
  }
  const after = (await read(request, url)).summary;
  expect(after.unansweredOutCents + after.unansweredInCents).toBe(0);
});

test("an answer the server refuses comes back with a message", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  await start(page, url);
  const [first] = (await read(request, url)).review;
  await page.route("**/api/v1/review/*/answer", (route) => route.abort());
  const row = page.locator(`[data-review="${first!.id}"]`);
  await row.getByRole("button", { name: "Own account" }).click();
  await expect(toast(page, "Couldn’t save that change")).toBeVisible();
  await expect(row).toBeVisible();
});

test("a new install, a month that cannot load, and a slow one", async ({
  demo,
  page,
}) => {
  const empty = await demo({ state: "empty" });
  await page.goto(empty + "/");
  await expect(
    page.getByRole("link", { name: "Connect a bank" }),
  ).toBeVisible();

  const url = await demo();
  let let_ = () => {};
  const gate = new Promise<void>((resolve) => (let_ = resolve));
  await page.route("**/api/v1/overview", async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(url + "/");
  await expect(slot(page, "free").locator(".skeleton").first()).toBeVisible();
  let_();
  await expect(slot(page, "review").locator("[data-review]")).toHaveCount(4);
  await page.unroute("**/api/v1/overview");

  await page.route("**/api/v1/overview", (route) => route.abort());
  await page.goto(url + "/");
  await expect(page.getByRole("alert")).toContainText(
    "Couldn’t load your month",
    { timeout: 15_000 },
  );
  await page.unroute("**/api/v1/overview");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    slot(page, "free").locator("[data-money]").first(),
  ).toBeVisible();
});

test("trouble with a bank or the backups is said, with the way to fix it", async ({
  demo,
  page,
}) => {
  const url = await demo();
  await page.route("**/api/v1/overview", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        connections: [
          {
            id: "x",
            name: "Example Bank",
            state: "Sign in again",
            last: "2026-03-02T12:00:00Z",
          },
        ],
        backups: { kind: "failed", latestAt: null, message: "Disk full." },
      },
    });
  });
  await start(page, url);
  const said = page.getByRole("status");
  await expect(
    said.filter({ hasText: "Example Bank: sign in again" }),
  ).toContainText("Mar 2, 2026");
  await expect(
    said.filter({ hasText: "The last backup failed" }),
  ).toContainText("Disk full.");
  await expect(page.getByRole("link", { name: "See backups" })).toBeVisible();
  await page.getByRole("link", { name: "Fix it" }).click();
  await expect(page).toHaveURL(url + "/connections");
});

for (const scenario of specScenarios)
  for (const step of scenario.steps) {
    const { month, monthOf } = step.expected;
    if (!month || monthOf) continue;
    test(`SPEC section 5: ${scenario.name}, ${step.label}`, async ({
      demo,
      page,
      request,
    }) => {
      const url = await demo({
        date: step.asOf,
        state: "empty",
        seed(db) {
          loadFull(db, step.facts);
          retype(db, { full: true });
        },
      });
      await start(page, url);
      const o = await sameFigures(page, request, url);
      expect(o.summary).toMatchObject({ ...month });
      const shown = money(page, "free");
      if (month.freeToSpendCents != null)
        await expect(shown.first()).toHaveText(auto(month.freeToSpendCents));
      else if (o.summary.mode === "no-budget")
        await expect(shown.first()).toHaveText(auto(month.netSpendCents!));
    });
  }

test("100,000 transactions draw in under a second", async ({ demo, page }) => {
  const url = await demo({
    state: "empty",
    seed(db) {
      const account = db
        .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
        .pluck()
        .get();
      const categories = db
        .prepare("SELECT id FROM categories LIMIT 40")
        .pluck()
        .all();
      const add = db.prepare(
        `INSERT INTO transactions(account_id,date,amount_cents,merchant,category_id,type)
 VALUES(?,date('2026-03-18','-'||?||' days'),?,?,?,'regular')`,
      );
      db.transaction(() => {
        for (let i = 0; i < 100_000; i++)
          add.run(
            account,
            i % 1800,
            -100 - (i % 9000),
            `Shop ${i % 400}`,
            categories[i % categories.length],
          );
      })();
    },
  });
  await start(page, url);
  // The second visit, so that the browser's own first start is not counted.
  await page.goto(url + "/settings");
  await expect(
    page.getByRole("link", { name: "Overview", exact: true }),
  ).toBeVisible();
  const drawn = await page.evaluate(async () => {
    const from = performance.now();
    const link = [...document.querySelectorAll("a")].find(
      (a) => a.getAttribute("href") === "/",
    )!;
    link.click();
    while (!document.querySelector("[data-slot=free] [data-money]"))
      await new Promise(requestAnimationFrame);
    return performance.now() - from;
  });
  expect(drawn).toBeLessThan(1000);
  test.info().annotations.push({ type: "drawn", description: `${drawn} ms` });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true });
  test("the answer comes first, everything fits, and an answer is a tap", async ({
    demo,
    page,
    request,
  }) => {
    const url = await demo();
    await start(page, url);
    const o = await sameFigures(page, request, url);
    await expect(money(page, "free").first()).toBeInViewport();
    await expect(slot(page, "pace")).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const row = page.locator(`[data-review="${o.review[0]!.id}"]`);
    await row.getByRole("button", { name: "Own account" }).tap();
    await expect(row).toHaveCount(0);
    await expect(toast(page, "Kept as your own transfer")).toBeVisible();
  });
});

test("pending amounts link to their own section and stay out of posted net", async ({
  page,
  demo,
}) => {
  const url = await demo({
    seed(db) {
      db.prepare("UPDATE transactions SET pending=0 WHERE pending=1").run();
      const add = db.prepare(
        `INSERT INTO transactions(account_id,date,merchant,amount_cents,pending,type) SELECT id,'2026-03-01','Rental',?,1,'regular' FROM accounts WHERE currency='USD' LIMIT 1`,
      );
      add.run(-4500);
      add.run(6000);
    },
  });
  await page.goto(url + "/");
  const link = page.getByRole("link", { name: /Pending · 2/ });
  await expect(link).toContainText("$45.00 in charges · $60.00 in credits");
  await link.click();
  await expect(
    page.getByRole("heading", { name: /Pending · 2/ }),
  ).toBeVisible();
  await expect(page.locator("[data-row]")).toHaveCount(2);
  await expect(page.locator("[data-totals]")).toContainText("Posted net $0.00");
  await page.goto(url + "/transactions");
  await expect(page.locator("[data-row]").first()).toContainText("Rental");
  await expect(
    page.getByRole("heading", { name: /Posted ·/ }).first(),
  ).toBeVisible();
});
