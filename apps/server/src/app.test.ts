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
    expect(ctx.logs.some((line) => line.includes("/healthz"))).toBe(false);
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
    expect(page.nextCursor).toEqual(expect.any(String));
    expect(page.nextCursor).not.toBe(page.items[0].id);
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
    const food = listed.items.find(
      (row: { name: string }) => row.name === "Food",
    );
    expect(food.categories[0].name).toBe("Groceries");
    const bad = await ctx.app.request("/api/v1/accounts?limit=1.5", {
      headers: headers(),
    });
    expect(bad.status).toBe(400);
    const badBody = await bad.json();
    expect(badBody).toMatchObject({
      error: {
        code: "validation_error",
        fields: { limit: expect.any(String) },
      },
    });
    expect(badBody.error.fields.limit).not.toMatch(/Too big|expected number/i);
    const badCursor = await ctx.app.request(
      "/api/v1/accounts?cursor=not-a-cursor",
      { headers: headers() },
    );
    expect(badCursor.status).toBe(400);
    expect(await badCursor.json()).toMatchObject({
      error: { fields: { cursor: "Enter a valid cursor." } },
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
  expect(clientRoute("/budgets", "*/*")).toBe(false);
  expect(clientRoute("/budgets", undefined)).toBe(false);
  expect(clientRoute("/api/v1/accounts", "text/html")).toBe(false);
  expect(clientRoute("/mcp", "text/html")).toBe(false);
  expect(clientRoute("/app.js", "text/html")).toBe(false);
  expect(clientRoute("/assets/missing", "text/html")).toBe(false);
  expect(clientRoute("/fonts/missing", "text/html")).toBe(false);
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

test("category groups page by position then id when positions repeat", async () => {
  const ctx = withApp({
    seed(db) {
      db.prepare(
        "INSERT INTO category_groups(name,position) VALUES('Later',2)",
      ).run();
      db.prepare(
        "INSERT INTO category_groups(name,position) VALUES('First',1)",
      ).run();
      db.prepare(
        "INSERT INTO category_groups(name,position) VALUES('Also first',1)",
      ).run();
    },
  });
  try {
    const names: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await (
        await ctx.app.request(
          "/api/v1/category-groups?limit=1" +
            (cursor ? "&cursor=" + cursor : ""),
          { headers: headers() },
        )
      ).json();
      names.push(page.items[0].name);
      cursor = page.nextCursor;
    } while (cursor);
    const first = names.indexOf("Also first");
    const second = names.indexOf("First");
    expect(first).toBeGreaterThanOrEqual(0);
    expect(second).toBeGreaterThanOrEqual(0);
    expect(Math.abs(first - second)).toBe(1);
    expect(names.indexOf("Later")).toBeGreaterThan(Math.max(first, second));
  } finally {
    ctx.close();
  }
});

test("JSON writes reject malformed bodies and wrong content types", async () => {
  const ctx = withApp();
  try {
    const { createRoute, z } = await import("@hono/zod-openapi");
    const { HTTPException } = await import("hono/http-exception");
    ctx.app.post("/api/v1/conflict", () => {
      throw new HTTPException(409, { message: "nope" });
    });
    ctx.app.openapi(
      createRoute({
        method: "post",
        path: "/api/v1/echo",
        request: {
          body: {
            required: true,
            content: {
              "application/json": {
                schema: z.object({ name: z.string() }),
              },
            },
          },
        },
        responses: {
          200: {
            description: "Echo",
            content: {
              "application/json": { schema: z.object({ name: z.string() }) },
            },
          },
        },
      }),
      (c) => c.json(c.req.valid("json"), 200),
    );
    const write = {
      origin: "http://localhost",
    };
    const malformed = await ctx.app.request("/api/v1/echo", {
      method: "POST",
      headers: headers({ ...write, "content-type": "application/json" }),
      body: "{",
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({
      error: { code: "bad_request" },
    });
    const wrongType = await ctx.app.request("/api/v1/echo", {
      method: "POST",
      headers: headers({ ...write, "content-type": "text/plain" }),
      body: "name=Household",
    });
    expect(wrongType.status).toBe(415);
    expect(await wrongType.json()).toMatchObject({
      error: { code: "unsupported_media_type" },
    });
    const conflict = await ctx.app.request("/api/v1/conflict", {
      method: "POST",
      headers: headers(write),
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({
      error: { code: "request_failed" },
    });
  } finally {
    ctx.close();
  }
});

test("security and cache headers are set on errors, API and static files", async () => {
  const ctx = withApp();
  try {
    mkdirSync(join(ctx.dir, "web", "assets"), { recursive: true });
    writeFileSync(
      join(ctx.dir, "web", "index.html"),
      "<!doctype html><title>Budget Buddy</title>",
    );
    writeFileSync(join(ctx.dir, "web", "assets", "app-abc123.js"), "ok");
    ctx.app.get("/boom", () => {
      throw Error("boom");
    });
    const check = async (path: string, status: number, extra = {}) => {
      const response = await ctx.app.request(path, {
        headers: headers(extra),
      });
      expect(response.status, path).toBe(status);
      expect(response.headers.get("x-frame-options"), path).toBe("DENY");
      expect(response.headers.get("x-content-type-options"), path).toBe(
        "nosniff",
      );
      return response;
    };
    expect(
      (await check("/api/v1/status", 403, { host: "example.com" })).headers.get(
        "cache-control",
      ),
    ).toBe("no-store");
    await check("/api/v1/missing", 404, { accept: "text/html" });
    const limited = withApp({ bodyLimitBytes: 4 });
    try {
      const tooBig = await limited.app.request("/api/v1/status", {
        method: "POST",
        headers: headers({
          origin: "http://localhost",
          "content-type": "application/json",
        }),
        body: "0123456789",
      });
      expect(tooBig.status).toBe(413);
      expect(tooBig.headers.get("x-frame-options")).toBe("DENY");
    } finally {
      limited.close();
    }
    await check("/boom", 500);
    const api = await check("/api/v1/status", 200);
    expect(api.headers.get("cache-control")).toBe("no-store");
    const page = await check("/", 200, { accept: "text/html" });
    expect(page.headers.get("cache-control")).toBe("no-cache");
    const asset = await check("/assets/app-abc123.js", 200);
    expect(asset.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    // Room for Plaid's window is made on the one page that opens it.
    const policy = (response: Response) =>
      response.headers.get("content-security-policy");
    const connections = await check("/connections", 200, {
      accept: "text/html",
    });
    expect(policy(connections)).toContain("https://cdn.plaid.com");
    expect(connections.headers.get("cross-origin-opener-policy")).toBe(
      "same-origin-allow-popups",
    );
    for (const [path, status] of [
      ["/", 200],
      ["/budgets", 200],
      ["/connections/other", 200],
      ["/api/v1/status", 200],
    ] as const) {
      const other = await check(path, status, { accept: "text/html" });
      expect(policy(other), path).not.toContain("plaid");
      expect(other.headers.get("cross-origin-opener-policy"), path).toBe(
        "same-origin",
      );
    }
    const missingAsset = await ctx.app.request("/assets/missing", {
      headers: headers({ accept: "*/*" }),
    });
    expect(missingAsset.status).toBe(404);
  } finally {
    ctx.close();
  }
});

test("logs redact raw and URL-encoded secrets in paths and errors", async () => {
  const secret = "ab/c+d=";
  const upper = encodeURIComponent(secret);
  const lower = upper.replace(/%[0-9A-F]{2}/g, (hex) => hex.toLowerCase());
  const partial = "ab%2Fc+d=";
  const doubled = encodeURIComponent(upper);
  const forms = [secret, upper, lower, partial, doubled];
  const ctx = withApp({ secrets: [secret] });
  try {
    ctx.app.get("/boom-secret", () => {
      throw Error("failed " + lower);
    });
    for (const [index, form] of forms.entries()) {
      ctx.app.get("/boom-" + index, () => {
        throw Error("failed " + form);
      });
    }
    for (const [index, form] of forms.entries()) {
      expect(
        (
          await ctx.app.request("/api/v1/" + form, {
            headers: headers(),
          })
        ).status,
      ).toBeGreaterThanOrEqual(400);
      await ctx.app.request("/boom-" + index, {
        headers: headers(),
      });
    }
    await ctx.app.request("/boom-secret", { headers: headers() });
    const text = ctx.logs.join("\n");
    for (const form of forms) expect(text).not.toContain(form);
    expect(text).toContain("[redacted]");
    expect(text).toContain("[unmatched]");
    expect(text).not.toContain("/api/v1/");
  } finally {
    ctx.close();
  }
});

test("successful health checks are not logged", async () => {
  const ctx = withApp();
  try {
    await ctx.app.request("/healthz", { headers: headers() });
    expect(ctx.logs).toEqual([]);
  } finally {
    ctx.close();
  }
});

test("writes other than POST still need Origin, and MCP refuses an empty Origin", async () => {
  const ctx = withApp();
  try {
    for (const method of ["PUT", "PATCH", "DELETE"] as const) {
      ctx.app.on(method, "/api/v1/example", (c) => c.json({ ok: true }));
    }
    for (const method of ["PUT", "PATCH", "DELETE"] as const) {
      expect(
        (
          await ctx.app.request("/api/v1/example", {
            method,
            headers: headers(),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await ctx.app.request("/api/v1/example", {
            method,
            headers: headers({ origin: "http://localhost" }),
          })
        ).status,
      ).toBe(200);
    }
    expect(
      (
        await ctx.app.request("/mcp", {
          headers: headers({ origin: "" }),
        })
      ).status,
    ).toBe(403);
  } finally {
    ctx.close();
  }
});

test("normalised paths keep API cache rules and asset 404s uncached", async () => {
  const ctx = withApp();
  try {
    mkdirSync(join(ctx.dir, "web"), { recursive: true });
    writeFileSync(
      join(ctx.dir, "web", "index.html"),
      "<!doctype html><title>Budget Buddy</title>",
    );
    const encoded = await ctx.app.request("/%61pi/v1/status", {
      headers: headers(),
    });
    expect(encoded.status).toBe(200);
    expect(encoded.headers.get("cache-control")).toBe("no-store");
    const slashes = await ctx.app.request("//api/v1/status", {
      headers: headers({ accept: "text/html" }),
    });
    expect(slashes.headers.get("content-type") ?? "").not.toContain(
      "text/html",
    );
    const missing = await ctx.app.request("/assets/missing", {
      headers: headers({ accept: "text/html" }),
    });
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).not.toBe(
      "public, max-age=31536000, immutable",
    );
    const ok = await ctx.app.request("/api/v1/status", { headers: headers() });
    expect(ok.headers.get("referrer-policy")).toBe("no-referrer");
    expect(ok.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(ok.headers.get("cross-origin-opener-policy")).toBe("same-origin");
  } finally {
    ctx.close();
  }
});

test("deleted accounts, groups and categories stay off the lists", async () => {
  const ctx = withApp({
    seed(db) {
      db.prepare(
        "INSERT INTO accounts(kind,name,deleted_at) VALUES('cash','Gone','2026-01-01')",
      ).run();
      db.prepare("INSERT INTO accounts(kind,name) VALUES('cash','Kept')").run();
      const gone = db
        .prepare(
          "INSERT INTO category_groups(name,deleted_at) VALUES('Gone','2026-01-01') RETURNING id",
        )
        .pluck()
        .get();
      const kept = db
        .prepare(
          "INSERT INTO category_groups(name) VALUES('Kept') RETURNING id",
        )
        .pluck()
        .get();
      db.prepare(
        "INSERT INTO categories(name,group_id,deleted_at) VALUES('Gone',?,'2026-01-01')",
      ).run(kept);
      db.prepare("INSERT INTO categories(name,group_id) VALUES('Kept',?)").run(
        kept,
      );
      void gone;
    },
  });
  try {
    const accounts = await (
      await ctx.app.request("/api/v1/accounts", { headers: headers() })
    ).json();
    expect(accounts.items.map((row: { name: string }) => row.name)).toEqual([
      "Kept",
    ]);
    const groups = await (
      await ctx.app.request("/api/v1/category-groups", { headers: headers() })
    ).json();
    expect(groups.items.map((row: { name: string }) => row.name)).toContain(
      "Kept",
    );
    expect(groups.items.map((row: { name: string }) => row.name)).not.toContain(
      "Gone",
    );
    const kept = groups.items.find(
      (row: { name: string }) => row.name === "Kept",
    );
    expect(kept.categories.map((row: { name: string }) => row.name)).toEqual([
      "Kept",
    ]);
  } finally {
    ctx.close();
  }
});

test("APP_ORIGIN must match host, scheme and port", async () => {
  const ctx = withApp({
    allowedHosts: ["budget.test"],
    appOrigin: "https://budget.test",
  });
  try {
    ctx.app.post("/api/v1/example", (c) => c.json({ ok: true }));
    const write = (extra: Record<string, string>) =>
      ctx.app.request("/api/v1/example", {
        method: "POST",
        headers: headers(extra),
      });
    expect(
      (
        await write({
          host: "budget.test",
          origin: "https://budget.test",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await write({
          host: "localhost",
          origin: "https://budget.test",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await write({
          host: "budget.test",
          origin: "http://budget.test",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await write({
          host: "budget.test",
          origin: "https://budget.test:444",
        })
      ).status,
    ).toBe(403);
  } finally {
    ctx.close();
  }
});

test("a cursor from another list is refused", async () => {
  const ctx = withApp({
    seed(db) {
      db.prepare("INSERT INTO accounts(kind) VALUES('cash')").run();
      db.prepare("INSERT INTO accounts(kind) VALUES('checking')").run();
      db.prepare("INSERT INTO category_groups(name) VALUES('Food')").run();
      db.prepare("INSERT INTO category_groups(name) VALUES('Home')").run();
    },
  });
  try {
    const accounts = await (
      await ctx.app.request("/api/v1/accounts?limit=1", { headers: headers() })
    ).json();
    const groups = await (
      await ctx.app.request("/api/v1/category-groups?limit=1", {
        headers: headers(),
      })
    ).json();
    expect(accounts.nextCursor).toEqual(expect.any(String));
    expect(
      (
        await ctx.app.request(
          "/api/v1/category-groups?cursor=" + accounts.nextCursor,
          { headers: headers() },
        )
      ).status,
    ).toBe(400);
    const mixed = await ctx.app.request(
      "/api/v1/accounts?cursor=" +
        Buffer.from(JSON.stringify({ key: 1, id: "x" })).toString("base64url"),
      { headers: headers() },
    );
    expect(mixed.status).toBe(400);
    void groups;
  } finally {
    ctx.close();
  }
});

test("schema.ts matches the generated contract", async () => {
  const { execFileSync } = await import("node:child_process");
  const generated = execFileSync(
    "corepack",
    ["pnpm", "exec", "prettier", "--stdin-filepath", "schema.ts"],
    {
      encoding: "utf8",
      input: execFileSync(
        process.execPath,
        [
          resolve(
            import.meta.dirname,
            "../../../packages/api-client/generate-schema.mjs",
          ),
          "--stdout",
        ],
        { encoding: "utf8" },
      ),
    },
  );
  const committed = readFileSync(
    resolve(import.meta.dirname, "../../../packages/api-client/src/schema.ts"),
    "utf8",
  );
  expect(generated).toBe(committed);
});
