// A charge somebody knows is coming: scheduled in the app, shown beside the
// bills, and called out on Overview when the bank never shows it.
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, waitForTransitions } from "./support/app.ts";

const DATE = "2026-03-10";

test("schedule a charge, see it never arrive, take it back", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo({ date: DATE });

  // An agent schedules a charge that was due eight days ago and never came.
  const made = await request.post(`${url}/api/v1/scheduled-charges`, {
    headers: { origin: url },
    data: {
      merchant: "Harbor Water",
      amountCents: 8_450,
      dueDate: "2026-03-02",
    },
  });
  expect(made.status()).toBe(200);
  const missed = (await made.json()) as { id: string; state: string };
  expect(missed.state).toBe("missed");

  // Overview says so.
  await page.goto(url + "/");
  const alert = page.locator("[data-alert=missed-charges]");
  await expect(alert).toContainText("hasn’t shown up");
  await expect(alert).toContainText("Harbor Water");

  // Recurring lists it, with the same words.
  await alert.getByRole("link", { name: "Look into it" }).click();
  const item = page.locator(`[data-scheduled="${missed.id}"]`);
  await expect(item).toHaveAttribute("data-state", "missed");
  await expect(item).toContainText("Never showed up");
  await waitForTransitions(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
  ).toEqual([]);

  // A new one from the form counts as expected.
  await page.getByRole("button", { name: "Schedule a charge" }).click();
  await page.getByLabel("Merchant").fill("Metro Power");
  await page.getByLabel("Amount").fill("120.00");
  await page.getByLabel("Day it’s taken").fill("2026-03-20");
  await page.getByRole("button", { name: "Schedule it" }).click();
  await expect(
    page.locator("[data-scheduled]").filter({ hasText: "Metro Power" }),
  ).toHaveAttribute("data-state", "expected");

  // Taking the missed one back clears the alert.
  await item.getByRole("button", { name: /^Take it back/ }).click();
  await expect(item).toHaveCount(0);
  await page.goto(url + "/");
  await expect(page.locator("[data-alert=missed-charges]")).toHaveCount(0);
});

test("a duplicate is refused with the one already there", async ({
  demo,
  request,
}) => {
  const url = await demo({ date: DATE });
  const body = {
    merchant: "Harbor Water",
    amountCents: 8_450,
    dueDate: "2026-03-15",
  };
  const first = await request.post(`${url}/api/v1/scheduled-charges`, {
    headers: { origin: url },
    data: body,
  });
  expect(first.status()).toBe(200);
  const near = await request.post(`${url}/api/v1/scheduled-charges`, {
    headers: { origin: url },
    data: { ...body, amountCents: 9_000, dueDate: "2026-03-17" },
  });
  expect(near.status()).toBe(409);
  const bad = await request.post(`${url}/api/v1/scheduled-charges`, {
    headers: { origin: url },
    data: { ...body, dueDate: "2024-01-01" },
  });
  expect(bad.status()).toBe(400);
});
