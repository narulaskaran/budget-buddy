// Venmo's emails: connecting a Gmail that answers from memory, and what the
// transactions then say.
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { savePayments } from "../packages/db/src/payments.ts";
import type { Db } from "../packages/db/src/database.ts";
import { DEMO_DATE } from "./support/demo.ts";
import { expect, settled, test } from "./support/app.ts";
import { bankServer } from "./support/bank.ts";

const calm = async (page: Page) => {
  await settled(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
    [],
  );
};

const line = (db: Db, date: string, cents: number) =>
  db
    .prepare(
      `INSERT INTO transactions(account_id,date,amount_cents,merchant,description)
 SELECT id,?,?,'Venmo','VENMO PAYMENT 0000' FROM accounts ORDER BY id LIMIT 1 RETURNING id`,
    )
    .pluck()
    .get(date, cents) as string;

test("Gmail is connected, names past payments, and is disconnected", async ({
  page,
}) => {
  const bank = await bankServer();
  try {
    bank.db.exec(
      "INSERT INTO connections(environment,name) VALUES('production','Example Bank'); INSERT INTO accounts(kind,name) VALUES('checking','Checking')",
    );
    const dinner = line(bank.db, "2026-02-11", -4200);
    await page.goto(bank.url + "/connections");
    await page.getByRole("button", { name: "Connect Gmail" }).click();
    const sheet = page.locator(".drawer-popup");
    const file = sheet.getByLabel("Client file from Google");
    const choose = (content: object) =>
      file.setInputFiles({
        name: "client_secret_example.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(content)),
      });
    await choose({ web: { client_id: "a", client_secret: "b" } });
    await expect(sheet.getByRole("alert")).toContainText("Desktop app");
    await calm(page);
    await choose({
      installed: {
        client_id: bank.google.client.clientId,
        client_secret: bank.google.client.clientSecret,
      },
    });
    const link = sheet.getByRole("link", { name: "Open Google’s sign-in" });
    const question = (await link.getAttribute("href"))!;
    expect(question).toContain("gmail.readonly");
    const address = sheet.getByLabel("Address of that page");
    await address.fill("http://localhost/");
    await sheet.getByRole("button", { name: "Finish" }).click();
    await expect(sheet).toContainText("no answer from Google");
    await calm(page);
    await address.fill(bank.google.agree(question));
    await sheet.getByRole("button", { name: "Finish" }).click();

    const box = page.locator("[data-slot=mailbox]");
    await expect(box).toContainText("sam@example.com");
    await expect(box).toContainText("Up to date");
    await expect(box).toContainText("Last looked");
    await calm(page);
    await page.goto(`${bank.url}/transactions/${dinner}`);
    await expect(
      page.getByRole("heading", { name: "Venmo · Transfer" }),
    ).toBeVisible();
    // The payment is a transaction of its own, one step from the bank's line.
    await page
      .getByLabel("Venmo payment", { exact: true })
      .getByRole("button", { name: /You paid Alex Example/ })
      .click();
    await expect(
      page.getByRole("heading", { name: "Venmo · Alex Example" }),
    ).toBeVisible();
    await page.goto(bank.url + "/accounts");
    // Venmo has no balance to show, and none is said to be missing.
    await expect(page.getByText("Checking").first()).toBeVisible();
    await expect(page.getByText("Venmo", { exact: true })).toHaveCount(0);
    await calm(page);

    await page.goto(bank.url + "/connections");
    await page.getByRole("button", { name: "Disconnect Gmail" }).click();
    await expect(
      page.getByRole("button", { name: "Connect Gmail" }),
    ).toBeVisible();
    expect(bank.google.working()).toBe(0);
  } finally {
    await bank.close();
  }
});

test("a row says what for, a transfer what it is made of, and a wrong match can be put right", async ({
  page,
  demo,
}) => {
  const ids: Record<string, string> = {};
  const url = await demo({
    seed(db) {
      ids.doubt = line(db, DEMO_DATE, -2000);
      ids.cash = line(db, DEMO_DATE, 5000);
      const payment = (
        n: number,
        kind: "paid" | "received" | "cash-out",
        person: string | null,
        note: string | null,
        amountCents: number,
      ) => ({
        messageId: `m${n}`,
        paymentId: `400${n}`,
        kind,
        person,
        note,
        amountCents,
        from: kind === "paid" ? ("bank" as const) : ("balance" as const),
        at: `${DEMO_DATE}T0${n}:00:00.000Z`,
        date: DEMO_DATE,
      });
      savePayments(
        db,
        {
          payments: [
            payment(1, "paid", "Alex Example", "Dinner", 2000),
            payment(2, "paid", "Robin Sample", "Taxi", 2000),
            payment(3, "received", "Alex Example", "Tickets", 3000),
            payment(4, "received", "Kit Example", "Lunch", 2000),
            payment(5, "cash-out", null, null, 5000),
          ],
          unsigned: 0,
          readTo: null,
        },
        DEMO_DATE,
      );
    },
  });
  await page.goto(url + "/transactions");
  const cash = page.locator(`[data-txn="${ids.cash}"]`);
  await expect(cash).toContainText("Venmo · Cash out");
  await expect(cash).toContainText(
    "“Alex Example: Tickets, Kit Example: Lunch”",
  );

  await page.locator(`[data-txn="${ids.doubt}"] button`).first().click();
  const venmo = page.getByLabel("Venmo payment", { exact: true });
  // Two of the same size: one is taken, and the user can say which it was.
  await expect(venmo).toContainText("You paid Alex Example");
  await calm(page);
  await venmo.getByRole("button", { name: "Not this one" }).click();
  await expect(venmo).toContainText("You said this is none of these");
  await expect(
    page.getByRole("heading", { name: "Venmo", exact: true }),
  ).toBeVisible();
  await calm(page);
  await venmo.getByRole("button", { name: /You paid Robin Sample/ }).click();
  await expect(
    page.getByRole("heading", { name: "Venmo · Transfer" }),
  ).toBeVisible();
  await expect(venmo).toContainText("“Taxi”");

  await page.goto(`${url}/transactions/${ids.cash}`);
  await expect(venmo).toContainText("It is made of:");
  await expect(venmo.getByRole("listitem")).toHaveText([
    /Alex Example paid you/,
    /Kit Example paid you/,
  ]);
  await calm(page);
  // Each payment is its own transaction, with its own category.
  await venmo.getByRole("button", { name: /Kit Example.*Lunch/ }).click();
  await expect(
    page.getByRole("heading", { name: "Venmo · Kit Example" }),
  ).toBeVisible();
  await expect(page.locator(".drawer-popup")).toContainText("Restaurants");
  await calm(page);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});
