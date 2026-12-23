// Alerts as a person sets them up: an address in Settings, its secret, a test
// that arrives, and what the page says when nothing gets through.
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test as base, waitForTransitions } from "./support/app.ts";
import { bankServer, type BankServer } from "./support/bank.ts";

interface Receiver {
  url: string;
  status: number;
  got: { headers: Record<string, unknown>; body: string }[];
}

const test = base.extend<{ bank: BankServer; receiver: Receiver }>({
  bank: async ({ headless: _unused }, use) => {
    const server = await bankServer();
    await use(server);
    await server.close();
  },
  receiver: async ({ headless: _unused }, use) => {
    const receiver: Receiver = { url: "", status: 204, got: [] };
    const server = createServer(async (request, response) => {
      const parts: Buffer[] = [];
      for await (const part of request) parts.push(part as Buffer);
      receiver.got.push({
        headers: request.headers,
        body: Buffer.concat(parts).toString(),
      });
      response.writeHead(receiver.status).end();
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    receiver.url = `http://127.0.0.1:${port}/webhooks/money`;
    await use(receiver);
    server.closeAllConnections();
    server.close();
  },
});

test("add a webhook, test it, see it fail, remove it", async ({
  bank,
  receiver,
  page,
}) => {
  await page.goto(bank.url + "/settings");
  await page.getByRole("button", { name: "Add a webhook" }).click();
  const address = page.getByRole("textbox", { name: "Address" });
  await address.fill("ftp://example.com");
  await page.getByRole("button", { name: "Save webhook" }).click();
  await expect(page.getByRole("dialog")).toContainText("starts with http://");
  await address.fill(receiver.url);
  await page.getByRole("button", { name: "Save webhook" }).click();
  const secret = (await page
    .locator("[data-slot=webhook-secret]")
    .textContent())!.trim();
  expect(secret).toMatch(/^whsec_/);
  await page.getByRole("button", { name: "Done" }).click();

  const card = page.locator("[data-slot=webhook]");
  await expect(card).toContainText(receiver.url);
  await card.getByRole("button", { name: "Send a test" }).click();
  await expect(
    page.locator(".toast").filter({ hasText: "Test sent" }),
  ).toBeVisible();
  const [message] = receiver.got;
  expect(JSON.parse(message!.body).type).toBe("webhook.test");
  expect(message!.headers["webhook-signature"]).toBe(
    "v1," +
      createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
        .update(
          `${message!.headers["webhook-id"]}.${message!.headers["webhook-timestamp"]}.${message!.body}`,
        )
        .digest("base64"),
  );

  // A real alert that the receiver turns away is said on the page.
  bank.db
    .prepare(
      "INSERT INTO scheduled_charges(merchant,amount_cents,due_date) VALUES('Harbor Water',-8450,'2026-01-05')",
    )
    .run();
  receiver.status = 401;
  await bank.webhooks.check();
  await page.reload();
  await expect(card).toContainText("Not getting through");
  await expect(card).toContainText("It answered 401. 1 message is waiting");
  await waitForTransitions(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
  ).toEqual([]);
  if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT });

  await card.getByRole("button", { name: "Remove webhook" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Add a webhook" }),
  ).toBeVisible();
});
