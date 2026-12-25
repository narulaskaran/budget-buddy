// The start date as a person sets it, and what a change of type settles.
import { AxeBuilder } from "@axe-core/playwright";
import type { APIRequestContext, Page } from "@playwright/test";
import type { Db } from "../packages/db/src/database.ts";
import { retype } from "../packages/db/src/typing.ts";
import { expect, settled, test } from "./support/app.ts";

const calm = async (page: Page) => {
  await settled(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
    [],
  );
};
const count = async (api: APIRequestContext, url: string, query = "") => {
  const response = await api.get(`${url}/api/v1/transactions/totals${query}`);
  return ((await response.json()) as { count: number }).count;
};

test("a start date hides older transactions until it is cleared", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const all = await count(request, url);
  const recent = await count(request, url, "?from=2026-02-15");
  expect(recent).toBeGreaterThan(0);
  expect(recent).toBeLessThan(all);

  await page.goto(url + "/settings");
  const card = page.locator("[data-slot=start-date]");
  await card.getByLabel("Start on").fill("2026-02-15");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText(
    `${(all - recent).toLocaleString("en-US")} older transactions are hidden.`,
  );
  expect(await count(request, url)).toBe(recent);
  await calm(page);

  await page.goto(url + "/transactions?from=2025-01-01&to=2026-02-14");
  await settled(page);
  await expect(page.locator("[data-txn]")).toHaveCount(0);

  await page.goto(url + "/settings");
  await card.getByRole("button", { name: "Clear" }).click();
  await expect(card).toContainText("Everything shows, from");
  expect(await count(request, url)).toBe(all);
});

const PAY = "Example Pay";
/** Money in that the bank calls a transfer, with nothing on the other side. */
function moneyIn(db: Db) {
  db.prepare(
    `INSERT INTO transactions(account_id,date,amount_cents,merchant,plaid_primary)
 SELECT account_id, '2026-03-09', 12345, ?, 'TRANSFER_IN' FROM transactions
 WHERE deleted_at IS NULL ORDER BY id LIMIT 1`,
  ).run(PAY);
  retype(db);
}

test("a transfer says which way it went, and naming its type reviews it", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({ seed: moneyIn });
  await page.goto(url + "/transactions?search=" + encodeURIComponent(PAY));
  const row = page.locator("[data-txn]").filter({ hasText: PAY });
  await expect(row).toContainText("Moved in");
  const id = (await row.getAttribute("data-txn"))!;
  await page.goto(`${url}/transactions/${id}`);
  const box = page.locator(".drawer-popup");
  await expect(box).toContainText("Arrived in ");
  await expect(
    box.getByRole("checkbox", { name: "Reviewed" }),
  ).not.toBeChecked();
  await box.getByRole("button", { name: "Income", exact: true }).click();
  await expect(box.getByRole("checkbox", { name: "Reviewed" })).toBeChecked();
  await expect(box).toContainText("Received in ");
  await expect
    .poll(async () => {
      const { type, reviewed } = (await (
        await request.get(`${url}/api/v1/transactions/${id}`)
      ).json()) as { type: string; reviewed: boolean };
      return [type, reviewed];
    })
    .toEqual(["income", true]);
  await calm(page);
});
