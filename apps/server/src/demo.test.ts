import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test, vi } from "vitest";
import { fakePlaid } from "../../../packages/connectors/test/plaid/fake.ts";
import { readMonthSummary } from "@budget-buddy/db/budgets";
import { listRecurrings } from "@budget-buddy/db/recurring";
import { listReview } from "@budget-buddy/db/review";
import { start } from "@budget-buddy/db/storage";
import type { Db } from "@budget-buddy/db/database";
import { config } from "./config.ts";
import { buildDemo, openDemo } from "./demo.ts";
import { createServer } from "./server.ts";
import { headers } from "./test-app.ts";

const root = mkdtempSync(join(tmpdir(), "buddy-demo-test-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const count = (db: Db, where = "1") =>
  db
    .prepare(
      `SELECT count(*) FROM transactions WHERE deleted_at IS NULL AND ${where}`,
    )
    .pluck()
    .get() as number;
/** What the bank sent, whatever the household then did with it. */
const rows = (db: Db) =>
  db
    .prepare(
      `SELECT date, amount_cents, merchant, pending FROM transactions
       WHERE deleted_at IS NULL AND voided=0 ORDER BY 1,2,3,4`,
    )
    .all();

async function opened(dir: string, today: string) {
  const { store, sync } = await openDemo(dir, () => today);
  return {
    db: store.db,
    async close() {
      await sync.stop();
      store.close();
    },
  };
}

test("the household has something for every screen", async () => {
  const demo = await opened(join(root, "one"), "2026-03-18");
  const month = readMonthSummary(demo.db, "2026-03", "2026-03-18");
  const used = month.categories
    .filter((row) => row.budgeted)
    .map((row) => row.netSpendCents / row.effectiveCents);
  expect(used.filter((share) => share > 1)).toHaveLength(1);
  expect(used.filter((share) => share >= 0.9 && share <= 1)).toHaveLength(1);
  expect(month.freeToSpendCents).toBeGreaterThan(0);
  expect(listReview(demo.db, { limit: 50 }).items).toHaveLength(4);
  expect(count(demo.db, "excluded=1")).toBe(1);
  expect(count(demo.db, "spread_months>1")).toBe(1);
  expect(
    demo.db.prepare("SELECT count(*) FROM transaction_splits").pluck().get(),
  ).toBe(2);
  const bills = listRecurrings(demo.db, { limit: 50 }, "2026-03-18").items;
  const confirmed = bills.filter((b) => b.decision === "confirmed");
  expect(confirmed.length).toBeGreaterThanOrEqual(5);
  expect(confirmed.every((b) => b.categoryId !== null)).toBe(true);
  await demo.close();
});

test("a later start carries on from the same data", async () => {
  const dir = join(root, "later");
  await buildDemo(dir, "2026-03-18");
  const first = await opened(dir, "2026-03-18");
  const before = count(first.db);
  await first.close();

  const later = await opened(dir, "2026-05-02");
  expect(count(later.db)).toBeGreaterThan(before + 50);
  expect(count(later.db, "date>'2026-04-28'")).toBeGreaterThan(0);
  expect(count(later.db, "excluded=1")).toBe(1);
  expect(count(later.db, "spread_months>1")).toBe(1);
  expect(
    count(later.db, "category_id IS NULL AND category_source='none'"),
  ).toBe(0);
  const stepped = rows(later.db);
  await later.close();
  // A clock set back changes nothing.
  const back = await opened(dir, "2026-01-01");
  expect(rows(back.db)).toEqual(stepped);
  await back.close();

  // One catch-up and many small ones end in the same place.
  const daily = join(root, "daily");
  await buildDemo(daily, "2026-03-18");
  for (const day of ["2026-03-19", "2026-03-20", "2026-04-09"])
    await (await opened(daily, day)).close();
  const end = await opened(daily, "2026-05-02");
  expect(rows(end.db)).toEqual(stepped);
  await end.close();
});

test("switching to demo data leaves the real database alone", async () => {
  const data = join(root, "server");
  const env = { DATA_DIR: data, BACKUP_DIR: join(root, "server-backups") };
  const send = async (
    server: Awaited<ReturnType<typeof createServer>>,
    path: string,
    method = "GET",
  ) => {
    const response = await server.fetch(
      new Request("http://localhost" + path, {
        method,
        headers: headers({ origin: "http://localhost" }),
      }),
      { incoming: undefined },
    );
    return { status: response.status, body: await response.json() };
  };
  const mode = async (server: Awaited<ReturnType<typeof createServer>>) =>
    (await send(server, "/api/v1/status")).body.dataMode;

  let server = await createServer(config(env));
  // The test has no socket, so no peer address is checked.
  expect(await mode(server)).toBe("mock");
  expect((await send(server, "/api/v1/demo", "POST")).status).toBe(200);
  expect(await mode(server)).toBe("demo");
  await server.close();

  server = await createServer(config(env));
  expect(await mode(server)).toBe("demo");
  expect((await send(server, "/api/v1/demo", "DELETE")).status).toBe(200);
  expect(await mode(server)).toBe("mock");
  await server.close();

  const real = start(config(env).paths);
  expect(count(real.db)).toBe(0);
  real.db.prepare("INSERT INTO connections(environment) VALUES('mock')").run();
  real.close();
  server = await createServer(config(env));
  expect((await send(server, "/api/v1/demo", "POST")).status).toBe(409);
  await server.close();

  const only = join(root, "only");
  server = await createServer(config({ DATA_DIR: only, DATA_MODE: "demo" }));
  expect(await mode(server)).toBe("demo");
  expect((await send(server, "/api/v1/demo", "DELETE")).status).toBe(409);
  expect(existsSync(join(only, "budget-buddy.db"))).toBe(false);
  await server.close();
});

test("what a killed build left is swept, and a failed switch can be tried again", async () => {
  const dir = join(root, "swept", "demo");
  await buildDemo(dir, "2026-03-18");
  mkdirSync(dir + ".building-left", { recursive: true });
  await (await opened(dir, "2026-03-18")).close();
  expect(readdirSync(join(root, "swept"))).toEqual(["demo"]);

  // Its bank is gone, so opening fails after the database was locked.
  const meta = readFileSync(join(dir, "demo.json"), "utf8");
  writeFileSync(
    join(dir, "demo.json"),
    JSON.stringify({ ...JSON.parse(meta), connectionId: "gone" }),
  );
  await expect(opened(dir, "2026-03-18")).rejects.toThrow();
  writeFileSync(join(dir, "demo.json"), meta);
  await (await opened(dir, "2026-03-18")).close();
});

test("Plaid belongs to the real data, never to the demo", async () => {
  const calls: string[] = [];
  const fake = fakePlaid();
  vi.stubGlobal("fetch", ((url, init) => {
    calls.push(String(url));
    return fake.fetch(url, init);
  }) as typeof fetch);
  vi.stubEnv("PLAID_CLIENT_ID", "test-client-id");
  vi.stubEnv("PLAID_SECRET", "test-secret-value");
  const server = await createServer(
    config({
      DATA_DIR: join(root, "plaid"),
      BACKUP_DIR: join(root, "plaid-backups"),
      PLAID_ENV: "sandbox",
      PLAID_CLIENT_ID: "test-client-id",
      PLAID_SECRET: "test-secret-value",
    }),
  );
  const send = async (path: string, method = "GET", body?: object) =>
    server.fetch(
      new Request("http://localhost" + path, {
        method,
        headers: headers({
          origin: "http://localhost",
          "content-type": "application/json",
        }),
        body: body && JSON.stringify(body),
      }),
      { incoming: undefined },
    );
  try {
    const link = () =>
      send("/api/v1/connections/link", "POST", { product: "bank" });
    const opened = await link();
    expect(opened.status).toBe(200);
    const { sessionId } = (await opened.json()) as { sessionId: string };
    // Leaving for the demo now would lose what Link is about to hand back.
    expect((await send("/api/v1/demo", "POST")).status).toBe(409);
    await send("/api/v1/connections/link/" + sessionId, "DELETE");
    expect((await send("/api/v1/demo", "POST")).status).toBe(200);
    const before = calls.length;
    expect((await link()).status).toBe(503);
    expect(calls).toHaveLength(before);
    // The demo shows its own bank, which takes no slot.
    const shown = await (await send("/api/v1/connections")).json();
    expect(shown).toMatchObject({ demo: true, used: 0 });
    expect(shown.banks).toHaveLength(1);
    expect(calls).toHaveLength(before);
  } finally {
    await server.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

test("demo switch refuses new links while switching and re-checks before swapping", async () => {
  const fake = fakePlaid();
  vi.stubGlobal("fetch", ((url, init) =>
    fake.fetch(url, init)) as typeof fetch);
  vi.stubEnv("PLAID_CLIENT_ID", "test-client-id");
  vi.stubEnv("PLAID_SECRET", "test-secret-value");
  const makeServer = (name: string) =>
    createServer(
      config({
        DATA_DIR: join(root, name),
        BACKUP_DIR: join(root, name + "-backups"),
        PLAID_ENV: "sandbox",
        PLAID_CLIENT_ID: "test-client-id",
        PLAID_SECRET: "test-secret-value",
      }),
    );
  const req = (
    server: Awaited<ReturnType<typeof createServer>>,
    path: string,
    method = "GET",
    body?: object,
  ) =>
    server.fetch(
      new Request("http://localhost" + path, {
        method,
        headers: headers({
          origin: "http://localhost",
          "content-type": "application/json",
        }),
        body: body && JSON.stringify(body),
      }),
      { incoming: undefined },
    );
  try {
    // 1. New link opened while switching to demo is refused with 409.
    const first = await makeServer("demo-race-new");
    try {
      const callsBefore = fake.requests.length;
      const demoReq = req(first, "/api/v1/demo", "POST");
      await new Promise((resolve) => setTimeout(resolve, 1));
      const linkReq = req(first, "/api/v1/connections/link", "POST", {
        product: "bank",
      });
      const [demoRes, linkRes] = await Promise.all([demoReq, linkReq]);
      expect(linkRes.status).toBe(409);
      expect(fake.requests).toHaveLength(callsBefore);
      expect(demoRes.status).toBe(200);
    } finally {
      await first.close();
    }

    // 2. A link completing while demo is building aborts the swap.
    const second = await makeServer("demo-race-complete");
    try {
      const opened = await req(second, "/api/v1/connections/link", "POST", {
        product: "bank",
      });
      expect(opened.status).toBe(200);
      const { sessionId } = (await opened.json()) as { sessionId: string };
      // Cancel so demo switch starts, then complete the old session mid-build.
      await req(second, "/api/v1/connections/link/" + sessionId, "DELETE");
      const demoReq = req(second, "/api/v1/demo", "POST");
      await new Promise((resolve) => setTimeout(resolve, 1));
      const compReq = req(
        second,
        `/api/v1/connections/link/${sessionId}/complete`,
        "POST",
        {
          publicToken: fake.publicToken(),
          institutionId: "ins_109508",
          institutionName: "First Platypus Bank",
          accounts: [{ name: "Plaid Checking", mask: "0000" }],
        },
      );
      const [demoRes, compRes] = await Promise.all([demoReq, compReq]);
      expect(compRes.status).toBe(200);
      expect(demoRes.status).toBe(409);
      const status = await (await req(second, "/api/v1/status")).json();
      expect(status.dataMode).toBe("sandbox");
    } finally {
      await second.close();
    }
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
