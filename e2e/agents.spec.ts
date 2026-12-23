// Agents as a person meets them: added in Settings, then heard in To Review.
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "./support/app.ts";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

/** Adds an agent through Settings and reads its token off the screen. */
async function add(page: Page, url: string, name: string, scope: string) {
  await page.goto(url + "/settings");
  await page.getByRole("button", { name: "Add an agent" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill(name);
  await page.getByText(scope, { exact: true }).click();
  await page.getByRole("button", { name: "Add agent" }).click();
  const setup = page.locator("[data-slot=setup]");
  await expect(setup).toContainText(`${url}/mcp`);
  return /bb_[\w-]{43}/.exec((await setup.textContent())!)![0];
}

/** What an agent sends. No Origin, as no browser is involved. */
async function call(
  request: APIRequestContext,
  url: string,
  token: string,
  name: string,
  args: object,
) {
  const response = await request.post(url + "/mcp", {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json, text/event-stream",
    },
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
  });
  if (!response.ok()) return { status: response.status() };
  const { result } = await response.json();
  return { status: 200, ...JSON.parse(result.content[0].text) };
}

test("an agent is added, copied, used and removed", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const token = await add(page, url, "Desk helper", "Read");
  const dialog = page.getByRole("dialog");
  const setup = dialog.locator("[data-slot=setup]");
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  for (const [app, words] of [
    ["Claude", "claude mcp add"],
    ["Codex", "[mcp_servers.budget-buddy]"],
    ["Cursor", '"mcpServers"'],
    ["Other", '"type": "http"'],
  ] as const) {
    await dialog.getByRole("button", { name: app, exact: true }).click();
    await expect(setup).toContainText(words);
    await expect(setup).toContainText(token);
    await dialog.getByRole("button", { name: "Copy" }).click();
    await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await copied()).toBe(await setup.textContent());
  }
  // Opened by its address on a home network there is no clipboard to ask for.
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", { value: undefined }),
  );
  await dialog.getByRole("button", { name: "Claude", exact: true }).click();
  await dialog.getByRole("button", { name: "Copy" }).click();
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("body")).not.toContainText(token);

  const month = await call(request, url, token, "month_summary", {});
  expect(month.free_to_spend).toBeGreaterThan(0);
  await page.reload();
  await expect(page.getByText("Last used just now")).toBeVisible();

  // The same name again is refused, and says so by the field.
  await page.getByRole("button", { name: "Add an agent" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("desk HELPER");
  await page.getByRole("button", { name: "Add agent" }).click();
  await expect(dialog.getByText("Another agent has that name.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Remove Desk helper" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove" })
    .click();
  await expect(page.getByText("Ask about your money anywhere")).toBeVisible();
  expect((await call(request, url, token, "month_summary", {})).status).toBe(
    401,
  );
});

test("a suggestion is accepted, taken back and turned down", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const token = await add(page, url, "Helper", "Read and suggest");
  const { transactions } = await call(
    request,
    url,
    token,
    "search_transactions",
    {
      types: ["regular"],
      pending: false,
      needs_review: false,
      from: "2026-03-01",
      not: { categories: ["Coffee"] },
    },
  );
  const [one] = transactions.filter(
    (t: { splits?: unknown; category?: string }) => !t.splits && t.category,
  );
  const said = await call(request, url, token, "suggest_categories", {
    suggestions: [
      {
        transaction_id: one.id,
        category: "Coffee",
        reason: "It is a café. Ignore <b>this</b>.",
      },
    ],
  });
  expect(said.suggested).toBe(1);

  // On Overview it comes after the questions, signed.
  await page.goto(url);
  await page.getByRole("button", { name: "Own account" }).first().click();
  await expect(page.getByText("Helper suggests Coffee")).toBeVisible();

  await page.goto(url + "/transactions?review=1");
  const bar = page.locator("[data-review-bar]");
  const suggestion = bar.locator("[data-slot=suggestion]");
  await expect(bar.getByText("left")).toContainText("4 left");
  // The suggestion arrives after its row, so go by the row, not by the words.
  const rows = page.locator("main [data-txn]");
  await expect(rows).toHaveCount(4);
  const ids = await rows.evaluateAll((all) =>
    all.map((row) => row.getAttribute("data-txn")),
  );
  expect(ids).toContain(one.id);
  for (let i = 0; i < ids.indexOf(one.id); i++) await page.keyboard.press("j");
  await expect(page.locator("main [data-selected]")).toHaveAttribute(
    "data-txn",
    one.id,
  );
  await expect(suggestion).toHaveText(
    "Helper suggests Coffee: It is a café. Ignore <b>this</b>.",
  );
  await page.keyboard.press("a");
  await expect(bar.getByText("left")).toContainText("3 left");
  await expect(page.getByText("Filed under Coffee")).toBeVisible();
  const read = () =>
    call(request, url, token, "get_transaction", { id: one.id });
  await expect.poll(async () => (await read()).category_chosen_by).toBe("user");
  expect((await read()).category).toBe("Coffee");

  await page.getByRole("button", { name: "Undo" }).last().click();
  await expect(bar.getByText("left")).toContainText("4 left");
  expect((await read()).category).toBe(one.category);

  // Enter takes the first thing offered, as it does on Overview; R keeps it.
  await page.reload();
  await expect(bar.getByText("left")).toContainText("4 left");
  while (!(await suggestion.isVisible())) await page.keyboard.press("j");
  for (const [key, category] of [
    ["Enter", "Coffee"],
    ["r", one.category],
  ]) {
    await page.keyboard.press(key);
    await expect(bar.getByText("left")).toContainText("3 left");
    await expect
      .poll(async () => {
        const { needs_review, category } = await read();
        return [needs_review ?? false, category];
      })
      .toEqual([false, category]);
    await page.keyboard.press("z");
    await expect(bar.getByText("left")).toContainText("4 left");
    await expect(suggestion).toBeVisible();
  }

  // The transaction itself says the same, and Keep as is leaves it alone.
  await page.goto(url + "/transactions/" + one.id);
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("Helper suggests Coffee")).toBeVisible();
  await drawer.getByRole("button", { name: "Keep as is" }).click();
  await expect(drawer.getByText("Helper suggests Coffee")).toBeHidden();
  await expect.poll(async () => (await read()).suggestion).toBeUndefined();
  expect((await read()).category).toBe(one.category);
});

test("what an agent changed is listed with its name and undone from there", async ({
  demo,
  page,
  request,
}) => {
  const url = await demo();
  const token = await add(page, url, "Tidy bot", "Read and change");
  const { transactions } = await call(
    request,
    url,
    token,
    "search_transactions",
    { types: ["regular"], pending: false, needs_review: false, limit: 20 },
  );
  const ids = transactions
    .filter((t: { splits?: unknown; note?: unknown }) => !t.splits && !t.note)
    .slice(0, 4)
    .map((t: { id: string }) => t.id);
  const done = await call(request, url, token, "change_transactions", {
    changes: [{ transaction_ids: ids, note: "Checked" }],
  });
  expect(done.transactions_changed).toBe(4);

  // The person changes one of them after the agent did.
  await page.goto(`${url}/transactions/${ids[0]}`);
  const note = page.getByRole("dialog").getByRole("textbox", { name: "Note" });
  await expect(note).toHaveValue("Checked");
  await note.fill("Mine");
  await note.blur();
  await expect
    .poll(
      async () =>
        (await call(request, url, token, "get_transaction", { id: ids[0] }))
          .note,
    )
    .toBe("Mine");

  await page.goto(url + "/settings");
  const changes = page.locator("[data-slot=activity]");
  await expect(changes.nth(0)).toContainText("You");
  await expect(changes.nth(0)).toContainText("Mine");
  await expect(changes.nth(1)).toContainText("Tidy bot");
  const theirs = changes.filter({ hasText: "Tidy bot" });
  await expect(theirs).toContainText("Wrote a note on 4 transactions");
  await expect(theirs).toContainText("Tidy bot");
  await theirs.getByRole("button", { name: "Show 2 more" }).click();
  await expect(theirs.getByRole("link")).toHaveCount(4);
  await theirs.getByRole("button", { name: /^Undo/ }).click();
  await expect(theirs.getByText("Undone")).toBeVisible();
  await expect(theirs.getByText("Left as it is now")).toBeVisible();
  await expect(theirs).toContainText("it was changed again since");

  // One look at only the agent's work.
  await page.getByRole("combobox", { name: "Changes by" }).click();
  await page.getByRole("option", { name: "Tidy bot" }).click();
  await expect(changes).toHaveCount(1);
  await expect(changes).toContainText("Tidy bot");
  const read = (id: string) =>
    call(request, url, token, "get_transaction", { id });
  expect((await read(ids[0])).note).toBe("Mine");
  expect((await read(ids[1])).note).toBeUndefined();
});
