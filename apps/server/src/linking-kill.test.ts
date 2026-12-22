// A real process, killed with no warning at each step of an exchange, then a
// new one over the same database.
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { plaidBank } from "@budget-buddy/connectors";
import { productionLock, slotsUsed } from "@budget-buddy/db/connections";
import { credentials } from "@budget-buddy/db/secrets";
import { start } from "@budget-buddy/db/storage";
import { fakePlaid } from "../../../packages/connectors/test/plaid/fake.ts";
import { createLinking } from "./linking.ts";
import { createSync } from "./sync.ts";

let fake = fakePlaid();
let server: Server;
let url = "";
/** Set to kill the child with the exchange in Plaid's hands. */
let inFlight: (() => void) | null = null;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => {
      const reply = fake.answer(request.url!, JSON.parse(body));
      fake.requests.push({
        path: request.url!,
        url: request.url!,
        body: JSON.parse(body),
      });
      // Plaid has made the token; the reply never gets there.
      if (inFlight && request.url === "/item/public_token/exchange")
        return inFlight();
      response.writeHead(reply.status, { "content-type": "application/json" });
      response.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

async function killedAt(step: string) {
  fake = fakePlaid();
  const dir = mkdtempSync(join(tmpdir(), "buddy-kill-"));
  const child = spawn(
    process.execPath,
    [
      join(import.meta.dirname, "linking-child.ts"),
      dir,
      url,
      step,
      fake.publicToken(),
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let errors = "";
  child.stderr.on("data", (part) => (errors += part));
  inFlight = step === "in-flight" ? () => void child.kill("SIGKILL") : null;
  const signal = await new Promise((resolve) =>
    child.on("exit", (code, killed) => resolve(killed ?? code)),
  );
  inFlight = null;
  expect(errors).not.toContain("Error");
  expect(signal).toBe("SIGKILL");

  const store = start({
    file: join(dir, "example.db"),
    backups: join(dir, "backups"),
  });
  const today = () => "2026-03-10";
  const sync = createSync({
    db: store.db,
    file: store.db.name,
    today,
    worker: false,
    log: () => {},
  });
  const linking = createLinking({
    db: store.db,
    key: store.key,
    plaid: {
      environment: "production",
      connector: plaidBank({
        environment: "production",
        clientId: "client",
        secret: "secret",
        lock: productionLock(store.db, store.key),
        fetch: fake.fetch,
        today,
        log: () => {},
      }),
    },
    sync,
    afterLink: () => {},
    today,
    log: () => {},
  });
  const count = (table: string) =>
    store.db.prepare(`SELECT count(*) FROM ${table}`).pluck().get();
  await linking.start();
  await linking.idle();
  // Starting a second time changes nothing.
  const before = slotsUsed(store.db);
  await linking.start();
  await linking.idle();
  expect(slotsUsed(store.db)).toBe(before);
  const result = {
    list: linking.list(),
    exchanges: fake.calls("/item/public_token/exchange").length,
    intents: count("exchange_intents"),
    tokens: (
      store.db
        .prepare("SELECT connection_id FROM access_tokens")
        .pluck()
        .all() as string[]
    ).map((id) => credentials(store.db, store.key).accessToken(id)),
    async next() {
      return linking.createSession("bank");
    },
  };
  const after = await result.next().then(
    () => "free",
    () => "blocked",
  );
  await sync.stop();
  await linking.idle();
  store.close();
  rmSync(dir, { recursive: true, force: true });
  return { ...result, after };
}

describe("a process killed", () => {
  it("before the intent: nothing was sent and nothing is owed", async () => {
    const left = await killedAt("session");
    expect(left.exchanges).toBe(0);
    expect(left.list.used).toBe(0);
    expect(left.list.banks).toEqual([]);
    // The abandoned session holds the one link until it expires or is cancelled.
    expect(left.list.session).not.toBeNull();
  });

  it("after the slot is counted: it stays counted, unused", async () => {
    const left = await killedAt("counted");
    expect(left.exchanges).toBe(0);
    expect(left.list.used).toBe(1);
    expect(left.list.banks).toMatchObject([{ status: "unused" }]);
  });

  it("after the intent, before sending: recovers by itself", async () => {
    const left = await killedAt("intent");
    expect(left.exchanges).toBe(1);
    expect(left.list.used).toBe(1);
    expect(left.list.banks[0]).toMatchObject({ status: "upToDate" });
    expect(left.tokens).toEqual([expect.stringContaining("access-sandbox-")]);
    expect(left.intents).toBe(0);
    expect(left.after).toBe("free");
  });

  it.each(["sent", "in-flight", "replied", "committing"])(
    "at '%s': unresolved, counted, and never sent again",
    async (step) => {
      const left = await killedAt(step);
      expect(left.exchanges).toBe(step === "sent" ? 0 : 1);
      expect(left.list.used).toBe(1);
      expect(left.list.banks).toHaveLength(1);
      expect(left.list.banks[0]).toMatchObject({
        status: "unresolved",
        name: "First Platypus Bank",
        accounts: ["Plaid Checking"],
      });
      expect(left.list.banks[0]!.message).toContain("slot");
      expect(left.tokens).toEqual([]);
      expect(left.intents).toBe(0);
      expect(left.after).toBe("free");
    },
  );

  it.each(["committed", "backup"])(
    "at '%s': the bank is linked",
    async (step) => {
      const left = await killedAt(step);
      expect(left.exchanges).toBe(1);
      expect(left.list.used).toBe(1);
      expect(left.list.banks[0]!.status).not.toBe("unresolved");
      expect(left.tokens).toHaveLength(1);
      expect(left.after).toBe("free");
    },
  );
});
