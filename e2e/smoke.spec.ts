import { test, expect } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { app, serve } from "../apps/server/src/app.ts";
import { once } from "node:events";

test("built app renders", async ({ page }) => {
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw Error("Missing TCP address");
    await page.goto("http://127.0.0.1:" + address.port);
    await expect(
      page.getByRole("heading", { name: "Budget Buddy" }),
    ).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  } finally {
    server.close();
  }
});
