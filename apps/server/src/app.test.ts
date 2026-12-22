import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { bindWarning, calendarToday, config } from "./config.ts";
import { clientRoute } from "./app.ts";
import { buildOpenApi } from "./openapi.ts";
import { headers, withApp } from "./test-app.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

test("health endpoint responds without credentials", async () => {
  const ctx = withApp();
  try {
    const response = await ctx.app.request("/healthz", { headers: headers() });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  } finally {
    ctx.close();
  }
});

test("status reports flags and today, never secret values", async () => {
  const planted = {
    plaid: "planted-plaid-secret-value",
    key: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    token: "planted-access-token-value",
  };
  const ctx = withApp({
    plaidKeysSet: true,
    secretKeySet: true,
    secrets: [planted.plaid, planted.key, planted.token],
    seed(db) {
      db.prepare("INSERT INTO connections(environment) VALUES('mock')").run();
    },
  });
  try {
    const response = await ctx.app.request(
      "/api/v1/status?q=" + planted.token,
      {
        headers: headers(),
      },
    );
    const body = await response.json();
    expect(body).toEqual({
      version: "0.0.0",
      dataMode: "mock",
      plaidKeysSet: true,
      secretKeySet: true,
      today: "2026-03-10",
    });
    const text = JSON.stringify(body) + ctx.logs.join("\n");
    expect(text).not.toContain(planted.plaid);
    expect(text).not.toContain(planted.key);
    expect(text).not.toContain(planted.token);
    expect(ctx.logs.some((line) => line.includes("/api/v1/status"))).toBe(true);
    expect(ctx.logs.join("\n")).not.toContain("q=");
    const denied = await ctx.app.request("/api/v1/status", {
      headers: headers({ host: "example.com" }),
    });
    expect(denied.status).toBe(403);
    expect(ctx.logs.some((line) => line.includes('"status":403'))).toBe(true);
  } finally {
    ctx.close();
  }
});

test("accounts and category groups read the database, page, and keep integer cents", async () => {
  const ctx = withApp({
    seed(db) {
      db.prepare(
        "INSERT INTO accounts(kind,name,balance_cents,currency) VALUES('checking','Household',12345,'USD')",
      ).run();
      db.prepare(
        "INSERT INTO accounts(kind,name,balance_cents,currency) VALUES('credit','Card',-2000,'USD')",
      ).run();
      const group = db
        .prepare(
          "INSERT INTO category_groups(name,position) VALUES('Food',1) RETURNING id",
        )
        .pluck()
        .get();
      db.prepare(
        "INSERT INTO categories(name,group_id,position) VALUES('Groceries',?,1)",
      ).run(group);
    },
  });
  try {
    const first = await ctx.app.request("/api/v1/accounts?limit=1", {
      headers: headers(),
    });
    const page = await first.json();
    expect(page.items).toHaveLength(1);
    expect(Number.isInteger(page.items[0].balanceCents)).toBe(true);
    expect(page.nextCursor).toBe(page.items[0].id);
    const second = await ctx.app.request(
      "/api/v1/accounts?limit=1&cursor=" + page.nextCursor,
      { headers: headers() },
    );
    const rest = await second.json();
    expect(rest.items).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();
    const groups = await ctx.app.request("/api/v1/category-groups", {
      headers: headers(),
    });
    const listed = await groups.json();
    expect(listed.items[0].categories[0].name).toBe("Groceries");
    const bad = await ctx.app.request("/api/v1/accounts?limit=1.5", {
      headers: headers(),
    });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({
      error: {
        code: "validation_error",
        fields: { limit: expect.any(String) },
      },
    });
  } finally {
    ctx.close();
  }
});

test("GET requests do not change the database", async () => {
  const ctx = withApp({
    seed(db) {
      db.prepare("INSERT INTO accounts(kind) VALUES('cash')").run();
    },
  });
  try {
    const before = ctx.db.prepare("SELECT total_changes()").pluck().get();
    for (const path of [
      "/healthz",
      "/api/v1/status",
      "/api/v1/accounts",
      "/api/v1/category-groups",
    ])
      expect((await ctx.app.request(path, { headers: headers() })).status).toBe(
        200,
      );
    expect(ctx.db.prepare("SELECT total_changes()").pluck().get()).toBe(before);
  } finally {
    ctx.close();
  }
});

test("a route added later is covered by the access seam, including static files", async () => {
  const ctx = withApp();
  try {
    mkdirSync(ctx.dir + "/web", { recursive: true });
    writeFileSync(
      join(ctx.dir, "web", "index.html"),
      "<!doctype html><title>Budget Buddy</title>",
    );
    ctx.app.get("/later-route", (c) => c.text("added"));
    expect((await ctx.app.request("/later-route")).status).toBe(403);
    expect(
      (
        await ctx.app.request("/later-route", {
          headers: headers(),
        })
      ).status,
    ).toBe(200);
    expect((await ctx.app.request("/")).status).toBe(403);
    const page = await ctx.app.request("/budgets", {
      headers: headers({ accept: "text/html" }),
    });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Budget Buddy");
    expect(
      (
        await ctx.app.request("/missing.js", {
          headers: headers({ accept: "text/html" }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await ctx.app.request("/api/v1/missing", {
          headers: headers({ accept: "text/html" }),
        })
      ).status,
    ).toBe(404);
    expect((await ctx.app.request("/mcp", { headers: headers() })).status).toBe(
      404,
    );
  } finally {
    ctx.close();
  }
});

test("writes need a matching Origin and responses never include CORS", async () => {
  const ctx = withApp();
  try {
    ctx.app.post("/api/v1/example", (c) => c.json({ ok: true }));
    const denied: Record<string, string>[] = [
      {},
      { origin: "null" },
      { origin: "https://localhost" },
      { origin: "http://evil.test" },
      { origin: "http://localhost:9999" },
    ];
    for (const extra of denied) {
      const response = await ctx.app.request("/api/v1/example", {
        method: "POST",
        headers: headers(extra),
      });
      expect(response.status, JSON.stringify(extra)).toBe(403);
    }
    const ok = await ctx.app.request("/api/v1/example", {
      method: "POST",
      headers: headers({ origin: "http://localhost" }),
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("access-control-allow-origin")).toBeNull();
    expect(ok.headers.get("x-frame-options")).toBe("DENY");
    expect(ok.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
  } finally {
    ctx.close();
  }
});

test("mcp refuses browser origins", async () => {
  const ctx = withApp();
  try {
    const response = await ctx.app.request("/mcp", {
      method: "POST",
      headers: headers({ origin: "http://localhost" }),
    });
    expect(response.status).toBe(403);
  } finally {
    ctx.close();
  }
});

test("public peer injection is refused", async () => {
  const ctx = withApp({ peer: () => "8.8.8.8" });
  try {
    expect(
      (await ctx.app.request("/healthz", { headers: headers() })).status,
    ).toBe(403);
  } finally {
    ctx.close();
  }
});

test("body limit and unexpected errors hide internals", async () => {
  const ctx = withApp({
    bodyLimitBytes: 16,
    secrets: ["planted-plaid-secret-value"],
  });
  try {
    ctx.app.post("/api/v1/explode", () => {
      throw Error("planted-plaid-secret-value boom");
    });
    const large = await ctx.app.request("/api/v1/explode", {
      method: "POST",
      headers: headers({
        origin: "http://localhost",
        "content-type": "application/json",
      }),
      body: JSON.stringify({ pad: "xxxxxxxxxxxxxxxxxxxx" }),
    });
    expect(large.status).toBe(413);
    const boom = await ctx.app.request("/api/v1/explode", {
      method: "POST",
      headers: headers({ origin: "http://localhost" }),
    });
    expect(boom.status).toBe(500);
    expect(await boom.json()).toEqual({
      error: {
        code: "internal",
        message: "Something went wrong. Try again.",
      },
    });
    expect(ctx.logs.join("\n")).not.toContain("planted-plaid-secret-value");
  } finally {
    ctx.close();
  }
});

test("openapi document matches the committed contract", () => {
  const committed = JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, "../../../openapi/openapi.json"),
      "utf8",
    ),
  );
  expect(buildOpenApi()).toEqual(committed);
});

test("client routes are HTML GETs without a file extension", () => {
  expect(clientRoute("/budgets", "text/html")).toBe(true);
  expect(clientRoute("/api/v1/accounts", "text/html")).toBe(false);
  expect(clientRoute("/mcp", "text/html")).toBe(false);
  expect(clientRoute("/app.js", "text/html")).toBe(false);
});

test("calendar today uses the configured zone and 0.0.0.0 warns", () => {
  expect(calendarToday("UTC", new Date("2026-03-10T02:00:00Z"))).toBe(
    "2026-03-10",
  );
  expect(bindWarning("0.0.0.0")).toMatch(/without authentication/);
  expect(bindWarning("127.0.0.1")).toBeUndefined();
  expect(() => config({ APP_ORIGIN: "https://budget.test/path" })).toThrow(
    "APP_ORIGIN",
  );
});

test("paging 100000 accounts stays linear", async () => {
  const ctx = withApp({
    seed(db) {
      const insert = db.prepare(
        "INSERT INTO accounts(kind,name,balance_cents) VALUES('checking','Row',1)",
      );
      db.transaction(() => {
        for (let i = 0; i < 100_000; i++) insert.run();
      })();
    },
  });
  try {
    const started = Date.now();
    let cursor: string | null = null;
    let seen = 0;
    do {
      const url: string =
        "/api/v1/accounts?limit=100" + (cursor ? "&cursor=" + cursor : "");
      const page: { items: unknown[]; nextCursor: string | null } = await (
        await ctx.app.request(url, { headers: headers() })
      ).json();
      seen += page.items.length;
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toBe(100_000);
    expect(Date.now() - started).toBeLessThan(15_000);
  } finally {
    ctx.close();
  }
}, 30_000);
