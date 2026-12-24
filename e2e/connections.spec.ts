// Connections against the real server and a Plaid that answers from a file:
// first run, the demo, linking, repair, and ending a connection.
import { join } from "node:path";
import { rmSync } from "node:fs";
import { once } from "node:events";
import { AxeBuilder } from "@axe-core/playwright";
import { serve } from "../apps/server/src/app.ts";
import { config } from "../apps/server/src/config.ts";
import { createServer } from "../apps/server/src/server.ts";
import { makeTempDir } from "../tools/temp-run.ts";
import {
  CONNECTIONS_POLICY,
  CONTENT_SECURITY_POLICY,
  cspViolations,
  expect,
  settled,
  test as base,
} from "./support/app.ts";
import { bankServer, plaidWindow, type BankServer } from "./support/bank.ts";

const test = base.extend<{ bank: BankServer }>({
  bank: async ({ headless: _unused }, use) => {
    const server = await bankServer();
    await use(server);
    await server.close();
  },
});

const exchanges = (bank: BankServer) =>
  bank.plaid.calls("/item/public_token/exchange").length;
const calm = async (page: import("@playwright/test").Page) => {
  await settled(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
    [],
  );
};

test("without keys it says which settings to add, and offers the demo", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Look around with demo data" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Connect a bank" }).click();
  await expect(page).toHaveURL(/\/connections$/);
  const setup = page.locator("[data-slot=setup]");
  for (const name of ["PLAID_ENV", "PLAID_CLIENT_ID", "PLAID_SECRET"])
    await expect(setup).toContainText(name);
  await expect(setup.getByRole("link")).toHaveAttribute(
    "href",
    "https://dashboard.plaid.com/developers/keys",
  );
  await expect(page.locator("#content [data-slot=slots]")).toContainText(
    "Banks used: 0 of 10, for life",
  );
  await calm(page);
});

test("the demo is entered, labelled on every screen, and left in one action", async ({
  page,
}) => {
  const dir = makeTempDir("buddy-first-");
  // The running server logs each request; a test need not.
  const say = console.log;
  console.log = () => {};
  const app = await createServer(
    config({
      DATA_DIR: join(dir, "data"),
      BACKUP_DIR: join(dir, "backups"),
      TZ: "UTC",
    }),
  );
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  const url = `http://127.0.0.1:${port}`;
  try {
    await page.goto(url + "/");
    await expect(page.locator("[data-demo]")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Look around with demo data" })
      .click();
    await expect(page.locator("[data-slot=free]")).toBeVisible({
      timeout: 20_000,
    });
    for (const path of ["/", "/budgets", "/settings", "/connections"]) {
      await page.goto(url + path);
      await expect(page.locator("[data-demo]:visible")).toHaveText("Demo data");
    }
    await expect(page.getByText("This bank is made up")).toBeVisible();
    await page.getByRole("button", { name: "Sync Demo Bank" }).click();
    await expect(page.getByText("Synced Demo Bank")).toBeVisible();
    await expect(page.getByRole("button", { name: /Manage/ })).toHaveCount(0);

    await page.locator("[data-demo]:visible").click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Leave the demo" })
      .click();
    await expect(
      page.getByRole("button", { name: "Look around with demo data" }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("[data-demo]")).toHaveCount(0);
  } finally {
    console.log = say;
    if ("closeAllConnections" in server) server.closeAllConnections();
    server.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the first real bank: the key first, then Plaid, then its history", async ({
  page,
  bank,
}) => {
  const plaid = await plaidWindow(page);
  await page.goto(bank.url + "/connections");
  await page.getByRole("button", { name: "Connect a bank" }).click();
  const sheet = page.locator(".drawer-popup");
  await expect(sheet).toContainText("Banks used: 0 of 10, for life");
  await expect(sheet).toContainText("index.ts key");
  await sheet.getByLabel("Check code").fill("wrong");
  await page.keyboard.press("Enter");
  await expect(sheet).toContainText("does not match");
  await sheet.getByLabel("Check code").fill(bank.code);
  await page.keyboard.press("Enter");
  await expect(sheet.getByText("Something new")).toBeVisible();
  // Nothing of Plaid's is on the page until it is asked for.
  expect(
    await page.evaluate(() => document.querySelector('script[src*="plaid"]')),
  ).toBeNull();
  await calm(page);

  await sheet.getByRole("button", { name: "Continue to Plaid" }).click();
  await plaid.leave();
  await expect(
    page.getByRole("button", { name: "Connect a bank" }),
  ).toBeEnabled();
  // The page tells the server after Plaid's window has closed.
  await expect
    .poll(() => bank.linking.list())
    .toMatchObject({ used: 0, session: null });
  expect(exchanges(bank)).toBe(0);

  await page.getByRole("button", { name: "Connect a bank" }).click();
  await sheet.getByRole("button", { name: "Continue to Plaid" }).click();
  await plaid.signIn(bank.plaid.publicToken());
  await expect(page.getByText("Connected First Platypus Bank")).toBeVisible();
  const row = page.locator("[data-bank]");
  await expect(row).toContainText("First Platypus Bank");
  await expect(row).toContainText("Last sync just now");
  await expect(page.locator("#content [data-slot=slots]")).toContainText(
    "1 of 10",
  );
  expect(exchanges(bank)).toBe(1);
  const [stored] = bank.linking.list().banks;
  await expect(row).toContainText(stored!.state);
  await expect(row).toContainText(stored!.accounts.join(" · "));
  expect(await cspViolations(page)).toEqual([]);
});

/** A bank linked through the server, ready to look at. */
async function linked(bank: BankServer) {
  bank.linking.unlock(bank.code);
  const { sessionId } = await bank.linking.createSession("bank");
  await bank.linking.complete(sessionId, {
    publicToken: bank.plaid.publicToken(),
    institutionId: "ins_109508",
    institutionName: "First Platypus Bank",
    accounts: [{ name: "Plaid Checking", mask: "0000" }],
  });
  await bank.linking.idle();
}

test("a likely duplicate asks first, and a lost answer is asked for again", async ({
  page,
  bank,
}) => {
  await linked(bank);
  const plaid = await plaidWindow(page);
  await page.goto(bank.url + "/connections");
  const sheet = page.locator(".drawer-popup");
  const open = async () => {
    await page.getByRole("button", { name: "Connect a bank" }).click();
    // The banks already here come first, with repair.
    await expect(
      sheet.getByRole("button", { name: "Repair First Platypus Bank" }).first(),
    ).toBeVisible();
    await sheet.getByRole("button", { name: "Continue to Plaid" }).click();
  };
  await open();
  await plaid.signIn(bank.plaid.publicToken());
  await expect(sheet).toContainText("Already have First Platypus Bank?");
  await sheet.getByRole("button", { name: "Stop here" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator("#content [data-slot=slots]")).toContainText(
    "2 of 10",
  );
  expect(exchanges(bank)).toBe(1);

  await open();
  await plaid.signIn(bank.plaid.publicToken());
  await sheet
    .getByRole("button", { name: "Add it as a second connection" })
    .click();
  await expect(page.getByText("Connected First Platypus Bank")).toBeVisible();
  await expect(page.locator("#content [data-slot=slots]")).toContainText(
    "3 of 10",
  );
  expect(exchanges(bank)).toBe(2);

  // The server's first answer never arrives; the second is the same one.
  let lost = 0;
  await page.route("**/complete", async (route) => {
    if (lost++) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await open();
  await plaid.signIn(bank.plaid.publicToken(), "Tattersall Bank", "9999");
  await expect(page.getByText("Connected Tattersall Bank")).toBeVisible();
  expect(lost).toBe(2);
  expect(exchanges(bank)).toBe(3);
});

test("a bank is repaired, disconnected and removed, by keyboard", async ({
  page,
  bank,
}) => {
  await linked(bank);
  const { id } = bank.linking.list().banks[0]!;
  bank.db
    .prepare(
      "UPDATE connections SET connection_state='broken', error=? WHERE id=?",
    )
    .run("Sign in to your bank again: open repair for this connection.", id);
  const plaid = await plaidWindow(page);
  await page.goto(bank.url + "/connections");
  const row = page.locator(`[data-bank="${id}"]`);
  await expect(row).toContainText("Sign in again");
  await row
    .getByRole("button", { name: "Repair First Platypus Bank" })
    .press("Enter");
  await plaid.signIn("unused");
  await expect(page.getByText("First Platypus Bank is repaired")).toBeVisible();
  await expect(row).not.toContainText("Sign in again");
  // A repair costs nothing.
  expect(exchanges(bank)).toBe(1);
  await expect(page.locator("#content [data-slot=slots]")).toContainText(
    "1 of 10",
  );

  const manage = row.getByRole("button", { name: "Manage First Platypus" });
  await manage.press("Enter");
  const sheet = page.locator(".drawer-popup");
  await sheet
    .getByRole("button", { name: "Disconnect", exact: true })
    .press("Enter");
  await expect(row).toContainText("Disconnected");
  expect(
    bank.db.prepare("SELECT count(*) FROM transactions").pluck().get(),
  ).toBeGreaterThan(0);

  await manage.press("Enter");
  await expect(sheet).toContainText("its slot isn’t returned");
  await sheet.getByRole("button", { name: "Remove for good…" }).press("Enter");
  const confirm = sheet.getByRole("button", { name: "Remove for good" });
  await expect(confirm).toBeDisabled();
  await page.keyboard.type("First Platypus Bank");
  await expect(confirm).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(row).toHaveCount(0);
  await expect(page.locator("#content [data-slot=slots]")).toContainText(
    "1 of 10",
  );
  expect(
    bank.db.prepare("SELECT count(*) FROM transactions").pluck().get(),
  ).toBeGreaterThan(0);
});

test("a sign-in left open can be started over, and Plaid can be out of reach", async ({
  page,
  bank,
}) => {
  await linked(bank);
  await bank.linking.createSession("bank");
  await page.goto(bank.url + "/connections");
  await page.getByRole("button", { name: "Start over" }).click();
  await expect(page.getByText("left open")).toHaveCount(0);
  await page.route("https://cdn.plaid.com/**", (route) => route.abort());
  await page.getByRole("button", { name: "Connect a bank" }).click();
  await page.getByRole("button", { name: "Continue to Plaid" }).click();
  await expect(page.getByText("Plaid didn’t open")).toBeVisible();
  expect(bank.linking.list().session).toBeNull();
});

test("only Connections is served with room for Plaid", async ({
  page,
  bank,
}) => {
  const policies: string[] = [];
  page.on("response", (response) => {
    if (response.request().resourceType() === "document")
      policies.push(response.headers()["content-security-policy"]!);
  });
  await page.goto(bank.url + "/budgets");
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Connections" }).click();
  await expect(
    page.getByRole("heading", { name: "Connections", level: 1 }),
  ).toBeVisible();
  await nav.getByRole("link", { name: "Accounts" }).click();
  await expect(
    page.getByRole("heading", { name: "Accounts", level: 1 }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Connections", level: 1 }),
  ).toBeVisible();
  expect(policies).toEqual([
    CONTENT_SECURITY_POLICY,
    CONNECTIONS_POLICY,
    CONTENT_SECURITY_POLICY,
    CONNECTIONS_POLICY,
  ]);
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 780 } });
  test("everything fits, and the demo says so at the top", async ({
    page,
    bank,
    demo,
  }) => {
    await linked(bank);
    await page.goto(bank.url + "/connections");
    await expect(page.locator("[data-bank]")).toBeVisible();
    const wide = () =>
      page.evaluate(() => document.documentElement.scrollWidth);
    expect(await wide()).toBe(360);
    await calm(page);
    await page.getByRole("button", { name: "Connect a bank" }).tap();
    await expect(page.getByRole("dialog")).toContainText("Already here?");
    expect(await wide()).toBe(360);

    await page.goto((await demo()) + "/connections");
    await expect(page.locator("[data-demo]:visible")).toBeInViewport();
    expect(await wide()).toBe(360);
  });
});
