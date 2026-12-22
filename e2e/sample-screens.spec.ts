import { AxeBuilder } from "@axe-core/playwright";
import { test, expect, open } from "./support/app.ts";
for (const name of [
  "transactions",
  "transaction-drawer",
  "budgets",
  "accounts",
  "recurring",
  "cash-flow",
  "connections",
]) {
  test("sample screen " + name, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/gallery/screens/" + name);
    await expect(page.getByLabel("Sample screen", { exact: true })).toHaveValue(
      name,
    );
    if (name === "transaction-drawer")
      await expect(page.getByRole("dialog")).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
      [],
    );
  });
}
