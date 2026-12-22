// Amounts are read out in words, and category emoji stay inside their marks.
import { test, expect, open, everyPage, gallery } from "./support/app.ts";

test("signs are spoken as words, for every kind of amount", async ({
  page,
}) => {
  await open(page, gallery);
  // The accessibility tree, so the hidden symbols don't count.
  await expect(page.locator("#money dl")).toMatchAriaSnapshot(`
    - term: Spent (flow)
    - definition: spent $130.00
    - term: Refund (flow)
    - definition: received $25.00
    - term: Card balance (balance)
    - definition: minus $2,000.00
    - term: Checking balance (balance)
    - definition: $2,000.00
    - term: Up on February (delta)
    - definition: plus $40.00
    - term: Balance the bank didn’t send
    - definition: unknown amount
    - term: Zero
    - definition: $0.00
    - term: A very large sum
    - definition: minus $1,234,567,890.12
  `);
});

test("no bare emoji or unspoken amount on any page", async ({ page }) => {
  for (const path of everyPage) {
    await open(page, path);
    const found = await page.evaluate(() => {
      const bare: string[] = [];
      const walk = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT,
      );
      for (let node = walk.nextNode(); node; node = walk.nextNode())
        if (
          /\p{Extended_Pictographic}/u.test(node.textContent ?? "") &&
          !node.parentElement!.closest("[data-category]")
        )
          bare.push(node.textContent!);
      const unspoken = [...document.querySelectorAll("[data-money]")]
        .filter(
          (el) =>
            !el.querySelector(":scope > [aria-hidden]") ||
            !el.querySelector(":scope > .sr-only"),
        )
        .map((el) => el.textContent);
      return { bare, unspoken };
    });
    expect(found, path).toEqual({ bare: [], unspoken: [] });
  }
});
