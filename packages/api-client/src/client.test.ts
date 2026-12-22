import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";
import { once } from "node:events";
import { createClient, apiQueries } from "./index.ts";
import { serve } from "../../../apps/server/src/app.ts";
import { withApp, headers } from "../../../apps/server/src/test-app.ts";

test("generated types stay aligned with the OpenAPI contract", () => {
  const doc = JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, "../../../openapi/openapi.json"),
      "utf8",
    ),
  );
  const schema = readFileSync(
    resolve(import.meta.dirname, "schema.ts"),
    "utf8",
  );
  for (const name of Object.keys(doc.components.schemas))
    expect(schema).toContain("export type " + name);
  expect(Object.keys(doc.paths)).toEqual(
    expect.arrayContaining([
      "/healthz",
      "/api/v1/status",
      "/api/v1/accounts",
      "/api/v1/category-groups",
    ]),
  );
});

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
    const status = await client.status();
    expect(status.today).toBe("2026-03-10");
    const accounts = await client.accounts({ limit: 10 });
    expect(accounts.items[0]?.balanceCents).toBe(500);
    expect(apiQueries(client).status().queryKey).toEqual(["status"]);
    const denied = await ctx.app.request("/api/v1/status", {
      headers: headers({ host: "example.com" }),
    });
    expect(denied.status).toBe(403);
  } finally {
    server.close();
    ctx.close();
  }
});
