// The built app on a random loopback port, served by the real server.
import { once } from "node:events";
import { rmSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  test as base,
  expect,
  type Locator,
  type Page,
  type Request as Request_,
} from "@playwright/test";
import { createApp, serve } from "../../apps/server/src/app.ts";
import { backupService } from "../../apps/server/src/backups.ts";
import { start } from "../../packages/db/src/storage.ts";
import { makeTempDir } from "../../tools/temp-run.ts";
import { noPlaid } from "./linking.ts";
import { demoServer, type DemoOptions, type DemoServer } from "./demo.ts";

/** Written out here, so loosening the server's policy fails a test. */
export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

/** Connections alone also lets Plaid's window in. */
export const CONNECTIONS_POLICY =
  "default-src 'self'; script-src 'self' https://cdn.plaid.com; style-src 'self'; img-src 'self' data:; connect-src 'self' https://production.plaid.com https://sandbox.plaid.com; frame-src https://cdn.plaid.com; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
export const policyOf = (path: string) =>
  path === "/connections" ? CONNECTIONS_POLICY : CONTENT_SECURITY_POLICY;

type Fixtures = {
  /** A fresh demo server: `await page.goto((await demo()) + "/budgets")`. */
  demo: (options?: DemoOptions) => Promise<string>;
};

export const test = base.extend<Fixtures, { origin: string }>({
  demo: async ({ headless: _unused }, use) => {
    const servers: DemoServer[] = [];
    await use(async (options) => {
      const server = await demoServer(options);
      servers.push(server);
      return server.url;
    });
    for (const server of servers) server.close();
  },
  origin: [
    // Playwright wants a destructuring pattern here; we need nothing from it.
    async ({ headless: _unused }, use) => {
      const dir = makeTempDir("buddy-e2e-");
      const store = start({
        file: join(dir, "example.db"),
        backups: join(dir, "backups"),
      });
      const app = createApp({
        db: store.db,
        backups: backupService(store),
        linking: noPlaid(store),
        today: () => "2026-03-10",
        allowedHosts: [],
        version: "0.0.0",
        dataMode: "mock",
        plaidKeysSet: false,
        secretKeySet: false,
        webRoot: resolve(import.meta.dirname, "../../apps/web/dist"),
        log: () => {},
      });
      const server = serve({
        fetch: app.fetch,
        hostname: "127.0.0.1",
        port: 0,
      });
      try {
        await once(server, "listening");
        const address = server.address();
        if (!address || typeof address === "string")
          throw Error("Missing TCP address");
        await use(`http://127.0.0.1:${address.port}`);
      } finally {
        if ("closeAllConnections" in server) server.closeAllConnections();
        server.close();
        store.close();
        rmSync(dir, { recursive: true, force: true });
      }
    },
    { scope: "worker" },
  ],
  baseURL: async ({ origin }, use) => use(origin),
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      const found: string[] = [];
      Object.assign(window, { __csp: found });
      document.addEventListener("securitypolicyviolation", (event) => {
        found.push(
          `${event.violatedDirective} ${event.blockedURI} ${event.sourceFile ?? ""}`.trim(),
        );
      });
    });
    await use(page);
  },
});

export { expect };

export const screens = [
  "/",
  "/transactions",
  "/budgets",
  "/recurring",
  "/accounts",
  "/cash-flow",
  "/dashboards",
  "/views",
  "/views/new",
  "/rules",
  "/connections",
  "/settings",
] as const;

export const gallery = "/gallery";
export const sample = "/gallery/sample-overview";
export const everyPage = [
  ...screens,
  gallery,
  sample,
  "/gallery/error",
  "/no-such-page",
];

/** Loaded, with fonts in and every chart drawn. */
export async function open(page: Page, path: string) {
  // Kept so that a page that never renders can say why.
  const trouble: string[] = [];
  const onError = (error: Error) => trouble.push(error.message);
  const onFailed = (request: Request_) =>
    trouble.push(`${request.url()} ${request.failure()?.errorText}`);
  page.on("pageerror", onError).on("requestfailed", onFailed);
  const response = await page.goto(path);
  expect(response?.headers()["content-security-policy"], `CSP on ${path}`).toBe(
    policyOf(path),
  );
  await page
    .locator("h1")
    .first()
    .waitFor({ timeout: 15_000 })
    .catch(async () => {
      throw Error(
        `No heading on ${path}: status ${response?.status()}; ${trouble.join("; ")}; ${(await page.content()).slice(0, 600)}`,
      );
    });
  page.off("pageerror", onError).off("requestfailed", onFailed);
  if (path.startsWith(sample))
    await expect(page.locator("[data-review]").first()).toBeVisible();
  await settled(page);
}

export async function settled(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('[data-chart="loading"]')).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (window as unknown as { __csp?: string[] }).__csp ?? [],
    ),
  ).toEqual([]);
}

/** Wait two frames and let any finite CSS transitions/animations finish. */
export async function waitForTransitions(page: Page) {
  await page.evaluate(async () => {
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
    await Promise.all(
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === "running" &&
            a.effect?.getComputedTiming().iterations !== Infinity,
        )
        .map((a) => a.finished.catch(() => {})),
    );
  });
}

/** Goes down the review queue, a row at a time, to the one that shows `wanted`. */
export async function reviewUntil(page: Page, wanted: Locator) {
  const row = page.locator("main [data-selected]");
  await expect(row).toBeVisible();
  while (!(await wanted.isVisible())) {
    // The queue stops at its end, so a press too many would never come back.
    const id = (await row.getAttribute("data-txn"))!;
    await page.keyboard.press("j");
    await expect(row).not.toHaveAttribute("data-txn", id);
  }
}

/** Violations recorded since the last navigation. */
export const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
