import { serve } from "@hono/node-server";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { mockBank } from "@budget-buddy/connectors";
import { monthTotals } from "@budget-buddy/db/ledger";
import { start } from "@budget-buddy/db/storage";
import { createApp } from "./app.ts";
import { createSync } from "./sync.ts";
import { headers } from "./test-app.ts";

const TODAY = "2026-12-22";
const clean: (() => void)[] = [];
afterEach(() => {
  while (clean.length) clean.pop()!();
});

async function linked(
  options: {
    size?: number;
    scenario?:
      | "unlinkedPending"
      | "ambiguousPending"
      | "emptyHistory"
      | "repeatedPages"
      | "cursorReplay"
      | "changedDuringPagination"
      | "missingBalance"
      | "closedAccount";
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "buddy-sync-"));
  const store = start({
    file: join(dir, "example.db"),
    backups: join(dir, "backups"),
  });
  const connectionId = store.db
    .prepare(
      "INSERT INTO connections(environment,name) VALUES('mock','Demo Bank') RETURNING id",
    )
    .pluck()
    .get() as string;
  const bank = mockBank({ today: TODAY, seed: 7, ...options });
  const { publicToken } = bank.completeLink();
  const { accessToken } = await bank.connector.exchange(
    publicToken,
    new AbortController().signal,
  );
  const sync = createSync({
    db: store.db,
    file: store.db.name,
    today: () => TODAY,
    worker: false,
  });
  sync.register(connectionId, {
    connector: bank.connector,
    token: accessToken,
  });
  clean.push(() => {
    sync.stop();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { store, sync, bank, connectionId, dir };
}

test("the mock household synced in steps matches one full sync", async () => {
  const one = await linked();
  expect((await one.sync.sync(one.connectionId))[0]?.ok).toBe(true);
  const whole = monthTotals(one.store.db, "2026-12", TODAY);

  const stepped = await linked({ scenario: "emptyHistory" });
  for (let i = 0; i < 4; i++) {
    const report = (await stepped.sync.sync(stepped.connectionId))[0];
    expect(report?.ok, report?.error).toBe(true);
  }
  expect(monthTotals(stepped.store.db, "2026-12", TODAY)).toEqual(whole);
  expect(
    stepped.store.db
      .prepare("SELECT count(*) FROM transactions WHERE deleted_at IS NULL")
      .pluck()
      .get(),
  ).toBe(
    one.store.db
      .prepare("SELECT count(*) FROM transactions WHERE deleted_at IS NULL")
      .pluck()
      .get(),
  );
}, 20_000);

test("a second sync joins the first and a replay changes nothing", async () => {
  const ctx = await linked();
  const [a, b] = await Promise.all([
    ctx.sync.sync(ctx.connectionId),
    ctx.sync.sync(ctx.connectionId),
  ]);
  expect(a[0]?.ok).toBe(true);
  expect(b[0]?.cursor).toBe(a[0]?.cursor);
  const count = ctx.store.db
    .prepare("SELECT count(*) FROM transactions")
    .pluck()
    .get();
  const again = await ctx.sync.sync(ctx.connectionId);
  expect(again[0]?.ok).toBe(true);
  expect(
    ctx.store.db.prepare("SELECT count(*) FROM transactions").pluck().get(),
  ).toBe(count);
});

test("changedDuringPagination restarts and still imports", async () => {
  const ctx = await linked({ scenario: "changedDuringPagination" });
  const report = (await ctx.sync.sync(ctx.connectionId))[0];
  expect(report?.ok, report?.error).toBe(true);
  expect(
    ctx.store.db
      .prepare("SELECT count(*) FROM transactions WHERE deleted_at IS NULL")
      .pluck()
      .get(),
  ).toBeGreaterThan(100);
});

test("repeated pages and a cursor replay stay idempotent", async () => {
  const plain = await linked();
  await plain.sync.sync(plain.connectionId);
  const repeated = await linked({ scenario: "repeatedPages" });
  await repeated.sync.sync(repeated.connectionId);
  expect(
    repeated.store.db
      .prepare("SELECT count(*) FROM transactions WHERE deleted_at IS NULL")
      .pluck()
      .get(),
  ).toBe(
    plain.store.db
      .prepare("SELECT count(*) FROM transactions WHERE deleted_at IS NULL")
      .pluck()
      .get(),
  );
  const replay = await linked({ scenario: "cursorReplay" });
  await replay.sync.sync(replay.connectionId);
  const n = replay.store.db
    .prepare("SELECT count(*) FROM transactions")
    .pluck()
    .get();
  await replay.sync.sync(replay.connectionId);
  expect(
    replay.store.db.prepare("SELECT count(*) FROM transactions").pluck().get(),
  ).toBe(n);
}, 20_000);

test("pending posts with a tip and keeps notes; unlinked and ambiguous cases follow the spec", async () => {
  const linkedCase = await linked();
  await linkedCase.sync.sync(linkedCase.connectionId);
  const pending = linkedCase.store.db
    .prepare(
      `SELECT t.id FROM transactions t
       JOIN transaction_provider_links l ON l.transaction_id=t.id
       JOIN provider_transactions p ON p.id=l.provider_transaction_id
       WHERE p.provider_id=?`,
    )
    .pluck()
    .get("tx-2026-12-22-meal-pending") as string;
  linkedCase.store.db
    .prepare("UPDATE transactions SET notes='keep me', reviewed=1 WHERE id=?")
    .run(pending);
  linkedCase.bank.advance();
  await linkedCase.sync.sync(linkedCase.connectionId);
  const posted = linkedCase.store.db
    .prepare(
      `SELECT t.notes, t.reviewed, t.amount_cents, t.pending_transaction_id
       FROM transactions t
       JOIN transaction_provider_links l ON l.transaction_id=t.id
       JOIN provider_transactions p ON p.id=l.provider_transaction_id
       WHERE p.provider_id=?`,
    )
    .get("tx-2026-12-22-meal-posted") as Record<string, unknown>;
  expect(posted).toMatchObject({
    notes: "keep me",
    reviewed: 1,
    amount_cents: -5000,
    pending_transaction_id: pending,
  });

  const unlinked = await linked({ scenario: "unlinkedPending" });
  await unlinked.sync.sync(unlinked.connectionId);
  const pending2 = unlinked.store.db
    .prepare(
      `SELECT t.id FROM transactions t
       JOIN transaction_provider_links l ON l.transaction_id=t.id
       JOIN provider_transactions p ON p.id=l.provider_transaction_id
       WHERE p.provider_id=?`,
    )
    .pluck()
    .get("tx-2026-12-22-meal-pending") as string;
  unlinked.store.db
    .prepare("UPDATE transactions SET notes='matched' WHERE id=?")
    .run(pending2);
  unlinked.bank.advance();
  await unlinked.sync.sync(unlinked.connectionId);
  expect(
    unlinked.store.db
      .prepare(
        `SELECT t.notes FROM transactions t
         JOIN transaction_provider_links l ON l.transaction_id=t.id
         JOIN provider_transactions p ON p.id=l.provider_transaction_id
         WHERE p.provider_id=?`,
      )
      .pluck()
      .get("tx-2026-12-22-meal-posted"),
  ).toBe("matched");

  const ambiguous = await linked({ scenario: "ambiguousPending" });
  await ambiguous.sync.sync(ambiguous.connectionId);
  ambiguous.bank.advance();
  await ambiguous.sync.sync(ambiguous.connectionId);
  const asked = ambiguous.store.db
    .prepare(
      `SELECT count(*) FROM transactions t
       JOIN transaction_provider_links l ON l.transaction_id=t.id
       JOIN provider_transactions p ON p.id=l.provider_transaction_id
       WHERE p.provider_id IN ('tx-2026-12-22-meal-posted','tx-2026-12-22-meal-other')
         AND t.needs_review=1`,
    )
    .pluck()
    .get();
  expect(asked).toBe(2);
}, 20_000);

test("a failed sync records a plain reason and does not throw", async () => {
  const ctx = await linked();
  ctx.bank.fail("temporarilyDown");
  const report = (await ctx.sync.sync(ctx.connectionId))[0];
  expect(report?.ok).toBe(false);
  expect(report?.error).toMatch(/cannot be reached|Try again/i);
  expect(
    ctx.store.db.prepare("SELECT error FROM connections").pluck().get(),
  ).toBeTruthy();
});

test("a failure inside one bank's sync rolls it back and does not block other banks", async () => {
  const ctx = await linked();
  const secondConn = ctx.store.db
    .prepare(
      "INSERT INTO connections(environment,name) VALUES('mock','Second Bank') RETURNING id",
    )
    .pluck()
    .get() as string;
  const secondBank = mockBank({ today: TODAY, seed: 9 });
  const { accessToken: secondToken } = await secondBank.connector.exchange(
    secondBank.completeLink().publicToken,
    new AbortController().signal,
  );
  // First bank returns a broken batch (unknown account id on a transaction) that fails inside applySync.
  const firstToken = (
    await ctx.bank.connector.exchange(
      ctx.bank.completeLink().publicToken,
      new AbortController().signal,
    )
  ).accessToken;
  ctx.sync.register(ctx.connectionId, {
    connector: {
      ...ctx.bank.connector,
      async syncPage(access, cursor, signal) {
        const page = await ctx.bank.connector.syncPage(access, cursor, signal);
        return {
          ...page,
          added: page.added.map((row, i) =>
            i === 0 ? { ...row, providerAccountId: "missing-account" } : row,
          ),
        };
      },
    },
    token: firstToken,
  });
  ctx.sync.register(secondConn, {
    connector: secondBank.connector,
    token: secondToken,
  });

  const reports = await ctx.sync.sync();
  expect(reports).toHaveLength(2);
  const first = reports.find((r) => r.connectionId === ctx.connectionId);
  const second = reports.find((r) => r.connectionId === secondConn);
  expect(first?.ok).toBe(false);
  expect(second?.ok, second?.error).toBe(true);
  // First bank left no half state.
  expect(
    ctx.store.db
      .prepare("SELECT count(*) FROM accounts WHERE connection_id=?")
      .pluck()
      .get(ctx.connectionId),
  ).toBe(0);
  // Second bank synced completely.
  expect(
    ctx.store.db
      .prepare("SELECT count(*) FROM accounts WHERE connection_id=?")
      .pluck()
      .get(secondConn),
  ).toBeGreaterThan(0);
});

test("an account edit during a worker import waits and then succeeds", async () => {
  const ctx = await linked({ size: 20_000 });
  const sync = createSync({
    db: ctx.store.db,
    file: ctx.store.db.name,
    today: () => TODAY,
    worker: true,
  });
  sync.register(ctx.connectionId, {
    connector: ctx.bank.connector,
    token: (
      await ctx.bank.connector.exchange(
        ctx.bank.completeLink().publicToken,
        new AbortController().signal,
      )
    ).accessToken,
  });
  const app = createApp({
    db: ctx.store.db,
    today: () => TODAY,
    allowedHosts: ["localhost"],
    version: "0.0.0",
    dataMode: "mock",
    plaidKeysSet: false,
    secretKeySet: false,
    webRoot: ctx.dir,
    log: () => {},
    sync,
  });
  const writeHeaders = {
    ...headers(),
    origin: "http://localhost",
    "content-type": "application/json",
  };
  const importing = app.request("/api/v1/sync", {
    method: "POST",
    headers: writeHeaders,
    body: JSON.stringify({ connectionId: ctx.connectionId }),
  });
  let accountId: string | undefined;
  const deadline = Date.now() + 50_000;
  while (!accountId && Date.now() < deadline) {
    const listed = await app.request("/api/v1/accounts", {
      headers: headers(),
    });
    expect(listed.status).toBe(200);
    const accounts = (await listed.json()) as { items: { id: string }[] };
    accountId = accounts.items[0]?.id;
    if (!accountId) await new Promise((resolve) => setTimeout(resolve, 20));
  }
  if (!accountId) {
    const failed = await importing;
    throw new Error(
      `import finished without accounts: ${failed.status} ${await failed.text()}`,
    );
  }
  const edited = await app.request(`/api/v1/accounts/${accountId}`, {
    method: "PATCH",
    headers: writeHeaders,
    body: JSON.stringify({ userName: "Household" }),
  });
  expect(edited.status).toBe(200);
  expect((await importing).status).toBe(200);
  expect(
    ctx.store.db
      .prepare("SELECT user_name FROM accounts WHERE id=?")
      .pluck()
      .get(accountId),
  ).toBe("Household");
}, 60_000);

test("stopping during an import leaves the connection healthy", async () => {
  const ctx = await linked({ size: 20_000 });
  const sync = createSync({
    db: ctx.store.db,
    file: ctx.store.db.name,
    today: () => TODAY,
    worker: true,
  });
  sync.register(ctx.connectionId, {
    connector: ctx.bank.connector,
    token: (
      await ctx.bank.connector.exchange(
        ctx.bank.completeLink().publicToken,
        new AbortController().signal,
      )
    ).accessToken,
  });
  const state = () =>
    ctx.store.db
      .prepare("SELECT connection_state, error FROM connections")
      .get();
  const before = state();
  const job = sync.sync();
  let waiting = false;
  while (!waiting) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await Promise.race([
      sync.waitForWrite(),
      new Promise((resolve) => setTimeout(() => resolve((waiting = true)), 5)),
    ]);
  }
  await sync.stop();
  expect((await job)[0]!.ok).toBe(false);
  expect(state()).toEqual(before);
}, 60_000);

test("CursorMoved from the worker is retried and does not mark the connection broken", async () => {
  const ctx = await linked();
  const sync = createSync({
    db: ctx.store.db,
    file: ctx.store.db.name,
    today: () => TODAY,
    worker: true,
  });
  sync.register(ctx.connectionId, {
    connector: ctx.bank.connector,
    token: (
      await ctx.bank.connector.exchange(
        ctx.bank.completeLink().publicToken,
        new AbortController().signal,
      )
    ).accessToken,
  });
  const token = (
    await ctx.bank.connector.exchange(
      ctx.bank.completeLink().publicToken,
      new AbortController().signal,
    )
  ).accessToken;
  sync.register(ctx.connectionId, {
    connector: {
      ...ctx.bank.connector,
      async syncPage(access, cursor, signal) {
        const page = await ctx.bank.connector.syncPage(access, cursor, signal);
        ctx.store.db
          .prepare(
            "INSERT INTO sync_cursors(connection_id, cursor) VALUES(?, '') ON CONFLICT(connection_id) DO UPDATE SET cursor=''",
          )
          .run(ctx.connectionId);
        return page;
      },
    },
    token,
  });
  const report = (await sync.sync(ctx.connectionId))[0];
  expect(report?.ok, report?.error).toBe(true);
  expect(
    ctx.store.db
      .prepare("SELECT connection_state FROM connections")
      .pluck()
      .get(),
  ).toBe("active");
});

test("an unexpected sync error stores a plain sentence without the raw message", async () => {
  const ctx = await linked();
  const secret = "planted-secret-token-value";
  const sync = createSync({
    db: ctx.store.db,
    file: ctx.store.db.name,
    today: () => TODAY,
    worker: false,
    secrets: [secret],
    log: () => {},
  });
  sync.register(ctx.connectionId, {
    connector: {
      ...ctx.bank.connector,
      syncPage: async () => {
        throw new Error("boom " + secret);
      },
    },
    token: (
      await ctx.bank.connector.exchange(
        ctx.bank.completeLink().publicToken,
        new AbortController().signal,
      )
    ).accessToken,
  });
  const report = (await sync.sync(ctx.connectionId))[0];
  expect(report?.error).toBe("Sync failed.");
  expect(report?.error).not.toContain(secret);
  expect(
    ctx.store.db.prepare("SELECT error FROM connections").pluck().get(),
  ).toBe("Sync failed.");
});

test("POST /api/v1/sync runs the job", async () => {
  const ctx = await linked();
  const app = createApp({
    db: ctx.store.db,
    today: () => TODAY,
    allowedHosts: ["localhost"],
    version: "0.0.0",
    dataMode: "mock",
    plaidKeysSet: false,
    secretKeySet: false,
    webRoot: ctx.dir,
    log: () => {},
    sync: ctx.sync,
  });
  const response = await app.request("/api/v1/sync", {
    method: "POST",
    headers: {
      ...headers(),
      origin: "http://localhost",
      "content-type": "application/json",
    },
    body: JSON.stringify({ connectionId: ctx.connectionId }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { items: { ok: boolean }[] };
  expect(body.items[0]?.ok).toBe(true);
});

test.skipIf(process.env.SYNC_SPEED !== "1")(
  "importing 100,000 rows keeps request latency under 500 ms",
  async () => {
    const ctx = await linked({ size: 100_000 });
    const app = createApp({
      db: ctx.store.db,
      today: () => TODAY,
      allowedHosts: ["localhost"],
      version: "0.0.0",
      dataMode: "mock",
      plaidKeysSet: false,
      secretKeySet: false,
      webRoot: ctx.dir,
      log: () => {},
      sync: createSync({
        db: ctx.store.db,
        file: ctx.store.db.name,
        today: () => TODAY,
        worker: true,
      }),
    });
    const sync = (app as unknown as { sync?: unknown }) && ctx;
    void sync;
    const service = createSync({
      db: ctx.store.db,
      file: ctx.store.db.name,
      today: () => TODAY,
      worker: true,
    });
    service.register(ctx.connectionId, {
      connector: ctx.bank.connector,
      token: (
        await ctx.bank.connector.exchange(
          ctx.bank.completeLink().publicToken,
          new AbortController().signal,
        )
      ).accessToken,
    });
    const server = serve({
      fetch: app.fetch,
      hostname: "127.0.0.1",
      port: 0,
    });
    clean.push(() => {
      service.stop();
      server.close();
    });
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    let worst = 0;
    let samples = 0;
    let running = true;
    const probe = (async () => {
      while (running) {
        const t0 = performance.now();
        await fetch(`http://127.0.0.1:${port}/api/v1/accounts`, {
          headers: { host: "localhost" },
        });
        worst = Math.max(worst, performance.now() - t0);
        samples += 1;
      }
    })();
    const started = performance.now();
    const report = (await service.sync(ctx.connectionId))[0];
    const took = performance.now() - started;
    running = false;
    await probe;
    expect(report?.ok, report?.error).toBe(true);
    expect(
      ctx.store.db
        .prepare("SELECT count(*) FROM transactions WHERE deleted_at IS NULL")
        .pluck()
        .get(),
    ).toBe(100_000);
    console.log(
      JSON.stringify({
        importMs: Math.round(took),
        worstRequestMs: Math.round(worst),
        samples,
      }),
    );
    expect(worst).toBeLessThan(500);
  },
  180_000,
);
