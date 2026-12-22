// How a screen's test gets the demo household.
import { expect, test } from "./support/app.ts";

test("the demo household answers with its known totals", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({ date: "2026-03-18" });
  const status = await (await request.get(url + "/api/v1/status")).json();
  expect(status).toMatchObject({ dataMode: "demo", today: "2026-03-18" });
  const month = await (
    await request.get(url + "/api/v1/months/2026-02")
  ).json();
  expect(month.netSpendCents).toBe(259144);
  await page.goto(url + "/budgets");
  await expect(page.getByRole("heading", { name: "Budgets" })).toBeVisible();
  await page.goto(url + "/settings");
  await expect(page.getByText("Demo data isn’t backed up")).toBeVisible();

  const empty = await demo({ state: "empty" });
  const none = await (await request.get(empty + "/api/v1/transactions")).json();
  expect(none.items).toEqual([]);
});
