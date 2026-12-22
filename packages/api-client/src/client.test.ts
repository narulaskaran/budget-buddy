import { expect, test } from "vitest";
import { once } from "node:events";
import { createClient, apiQueries, readApiError } from "./index.ts";
import { serve } from "../../../apps/server/src/app.ts";
import { withApp, headers } from "../../../apps/server/src/test-app.ts";

test("typed client and query helpers read the running API", async () => {
  const ctx = withApp({
    seed(db) {
      db.prepare(
        "INSERT INTO accounts(kind,name,balance_cents) VALUES('checking','Household',500)",
      ).run();
    },
  });
  const server = serve({
    fetch: ctx.app.fetch,
    hostname: "127.0.0.1",
    port: 0,
  });
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("port");
    const client = createClient({
      baseUrl: "http://127.0.0.1:" + address.port,
    });
    const status = await client.GET("/api/v1/status");
    expect(status.data?.today).toBe("2026-03-10");
    const accounts = await client.GET("/api/v1/accounts", {
      params: { query: { limit: 10 } },
    });
    expect(accounts.data?.items[0]?.balanceCents).toBe(500);
    expect(apiQueries(client).get("/api/v1/status").queryKey).toEqual([
      "get",
      "/api/v1/status",
    ]);
    const html = await readApiError(
      new Response("<html>bad gateway</html>", { status: 502 }),
      undefined,
    );
    expect(html.error.message).toBe("That request could not be completed.");
    const denied = await ctx.app.request("/api/v1/status", {
      headers: headers({ host: "example.com" }),
    });
    expect(denied.status).toBe(403);
  } finally {
    server.close();
    ctx.close();
  }
});
