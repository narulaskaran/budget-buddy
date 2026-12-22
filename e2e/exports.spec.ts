// The files a browser really saves, against the totals on screen.
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { formatMoney } from "../apps/web/src/lib/money.ts";
import { expect, test } from "./support/app.ts";

async function save(page: Page, name: string | RegExp) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name }).click(),
  ]);
  return {
    name: file.suggestedFilename(),
    text: await readFile(await file.path(), "utf8"),
  };
}
/** The demo's text has no quotes or commas before the amount. */
const sum = (text: string) =>
  text
    .trimEnd()
    .split("\r\n")
    .slice(1)
    .reduce((all, row) => all + Number(row.split(",")[2]!.replace(".", "")), 0);

test("what is filtered is what is saved, there and in Settings", async ({
  demo,
  page,
}) => {
  const url = await demo();
  await page.goto(
    url + "/transactions?from=2026-01-01&to=2026-02-28&search=grocer",
  );
  const totals = page.locator("[data-totals]");
  await expect(totals).toContainText("match");
  const file = await save(page, "Export");
  expect(file.name).toBe(
    "budget-buddy-transactions_2026-01-01_to_2026-02-28_saved-2026-03-18.csv",
  );
  const cents = sum(file.text);
  expect(cents).toBeLessThan(0);
  await expect(totals).toContainText(formatMoney(cents));

  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(page.locator("[data-slot=filtered]")).toContainText(
    formatMoney(cents),
  );
  expect((await save(page, "what you last filtered to")).text).toBe(file.text);
  const all = await save(page, "Download CSV");
  expect(all.text.length).toBeGreaterThan(file.text.length * 10);
  const everything = await save(page, "Download JSON");
  expect(everything.name).toBe("budget-buddy-everything_saved-2026-03-18.json");
  const { transactions, dashboards } = JSON.parse(everything.text);
  expect(transactions.length).toBeGreaterThan(300);
  expect(dashboards).toHaveLength(1);
});
