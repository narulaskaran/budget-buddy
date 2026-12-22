// The built app on a random loopback port, served by the real server.
import { once } from "node:events";
import {
  test as base,
  expect,
  type Page,
  type Request as Request_,
} from "@playwright/test";
import { app, serve } from "../../apps/server/src/app.ts";

/** The policy item 6 will send. Tests already hold the app to it. */
export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

function withPolicy(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * apps/server has no index.html fallback for client routes yet, so a reload of
 * /budgets would 404 there. This adds only that; delete it when the server does.
 * Every response carries the strict policy, so a violation fails in the browser.
 */
async function withFallback(request: Request): Promise<Response> {
  const response = await app.fetch(request);
  const page =
    request.method === "GET" &&
    request.headers.get("accept")?.includes("text/html");
  if (response.status !== 404 || !page) return withPolicy(response);
  return withPolicy(
    await app.fetch(new Request(new URL("/", request.url), request)),
  );
}

export const test = base.extend<object, { origin: string }>({
  origin: [
    // Playwright wants a destructuring pattern here; we need nothing from it.
    async ({ headless: _unused }, use) => {
      const server = serve({
        fetch: withFallback,
        hostname: "127.0.0.1",
        port: 0,
      });
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw Error("Missing TCP address");
      await use(`http://127.0.0.1:${address.port}`);
      if ("closeAllConnections" in server) server.closeAllConnections();
      server.close();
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
    CONTENT_SECURITY_POLICY,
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

/** Violations recorded since the last navigation. */
export const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
