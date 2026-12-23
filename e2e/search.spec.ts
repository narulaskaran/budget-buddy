// Search from anywhere, and the ledger's category column.
import type { APIRequestContext, Page } from "@playwright/test";
import { test, expect } from "./support/app.ts";

test.use({ viewport: { width: 1440, height: 900 } });

type Row = { id: string; merchant: string; categoryId: string | null };
const found = async (api: APIRequestContext, base: string, query: string) =>
  (await (await api.get(`${base}/api/v1/transactions?${query}`)).json()) as {
    items: Row[];
    nextCursor: string | null;
  };

const box = (page: Page) =>
  page.getByRole("dialog", { name: "Search and commands" });

async function search(page: Page, text: string) {
  await page.getByRole("button", { name: /^Search/ }).click();
  await expect(box(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.type(text);
}

test("search finds categories and transactions, and leads to each", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const { items, nextCursor } = await found(
    request,
    url,
    "search=grocer&limit=6",
  );
  expect(nextCursor).not.toBeNull();
  await page.goto(url + "/budgets");
  await search(page, "grocer");
  const options = box(page).getByRole("option");
  // Groceries itself, six of its transactions and the way to the rest.
  await expect(options).toHaveCount(8);
  await expect(options.first()).toHaveText(/Groceries/);
  await options.nth(1).click();
  await expect(page).toHaveURL(new RegExp(`/transactions/${items[0]!.id}`));
  await expect(page.locator(".drawer-popup")).toContainText(items[0]!.merchant);

  await page.goto(url + "/budgets");
  await search(page, "grocer");
  await box(page)
    .getByRole("option", { name: /See every/ })
    .click();
  await expect(page).toHaveURL(`${url}/transactions?search=grocer`);

  await search(page, "groceries");
  await expect(options.first()).toHaveText(/Groceries/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/transactions\?categories=/);
});

test("search says when it could not look, and when nothing is there", async ({
  demo,
  page,
}) => {
  const url = await demo();
  await page.goto(url + "/budgets");
  await search(page, "zzzz");
  await expect(box(page)).toContainText("Nothing by that name");
  await page.keyboard.press("Escape");
  await page.route("**/api/v1/transactions?*", (route) => route.abort());
  await search(page, "qqqq");
  await expect(box(page)).toContainText("Couldn’t search your transactions", {
    timeout: 15_000,
  });
});

test("a row is refiled where it stands, by keyboard, and undone", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const { items } = await found(request, url, "search=grocer&limit=1");
  const { id, categoryId } = items[0]!;
  const now = async () =>
    (await found(request, url, "search=grocer&limit=1")).items[0]!.categoryId;
  await page.goto(url + "/transactions?search=grocer");
  const file = page.locator(`[data-txn="${id}"] [data-file]`);
  await expect(file).toHaveText("🛒Groceries");
  await file.press("Enter");
  const picker = page.getByRole("dialog", { name: /^Category of/ });
  await expect(picker.getByRole("combobox")).toBeFocused();
  await page.keyboard.type("coff");
  await expect(picker.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(file).toContainText("Coffee");
  await expect(file).toBeFocused();
  // Refiling must not open the transaction behind the control.
  await expect(page).toHaveURL(`${url}/transactions?search=grocer`);
  await expect.poll(now).not.toBe(categoryId);
  await page
    .locator(".toast", { hasText: "Filed under Coffee" })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(file).toContainText("Groceries");
  await expect.poll(now).toBe(categoryId);
});
