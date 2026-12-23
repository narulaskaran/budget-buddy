// The webhook from an address in Settings to a signed message: what is told,
// when, how often, and what is held back.
import { createHmac } from "node:crypto";
import { scheduleCharge } from "@budget-buddy/db/scheduled-edits";
import { expect, test } from "vitest";
import { headers, withApp } from "./test-app.ts";
import { createWebhooks } from "./webhooks.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const URL_ = "http://receiver.test/hooks/money?token=hidden";
const JSON_HEADERS = {
  ...headers(),
  origin: "http://localhost",
  "content-type": "application/json",
};

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: string;
  event: { type: string; timestamp: string; data: Record<string, unknown> };
}

function harness() {
  const clock = { now: Date.parse("2026-03-10T12:00:00Z") };
  const sent: Sent[] = [];
  const logs: string[] = [];
  /** What the receiver does next. */
  const receiver = { answer: async (): Promise<Response> => new Response() };
  const base = withApp();
  const zone = { hours: 0 };
  const dateOf = (at: Date) =>
    new Date(at.getTime() + zone.hours * HOUR).toISOString().slice(0, 10);
  const webhooks = createWebhooks({
    db: base.db,
    key: base.key,
    dateOf,
    now: () => clock.now,
    log: (line) => logs.push(line),
    fetch: (async (url: string, init: RequestInit) => {
      expect(init.redirect).toBe("manual");
      sent.push({
        url,
        headers: init.headers as Record<string, string>,
        body: init.body as string,
        event: JSON.parse(init.body as string),
      });
      return receiver.answer();
    }) as unknown as typeof fetch,
  });
  const { db } = base;
  return {
    db,
    clock,
    zone,
    sent,
    logs,
    receiver,
    webhooks,
    /** The app with this webhook in it, over the same database. */
    schedule: (merchant = "Harbor Water", dueDate = "2026-03-05") =>
      scheduleCharge(
        db,
        { merchant, amountCents: 8_450, dueDate },
        { actor: "user" },
        dateOf(new Date(clock.now)),
      ).charge,
    bank(state = "active", lastSyncAt = "2026-03-10T11:00:00.000Z") {
      const id = db
        .prepare(
          "INSERT INTO connections(environment,name,connection_state,error) VALUES('mock','Example Bank',?,?) RETURNING id",
        )
        .pluck()
        .get(state, state === "broken" ? "Sign in again." : null) as string;
      db.prepare(
        "INSERT INTO sync_cursors(connection_id,last_sync_at) VALUES(?,?)",
      ).run(id, lastSyncAt);
      return {
        id,
        set: (next: string, at = lastSyncAt) => {
          db.prepare(
            "UPDATE connections SET connection_state=? WHERE id=?",
          ).run(next, id);
          db.prepare(
            "UPDATE sync_cursors SET last_sync_at=? WHERE connection_id=?",
          ).run(at, id);
        },
      };
    },
  };
}

test("a missed charge is told once, signed with the secret given", async () => {
  const h = harness();
  const { secret } = await h.webhooks.connect(URL_);
  const charge = h.schedule();
  await h.webhooks.check();
  await h.webhooks.check();
  expect(h.sent).toHaveLength(1);
  const [message] = h.sent;
  expect(message!.url).toBe(URL_);
  expect(message!.event).toEqual({
    type: "charge.missed",
    timestamp: "2026-03-10T12:00:00.000Z",
    data: {
      id: charge.id,
      merchant: "Harbor Water",
      amountCents: 8_450,
      dueDate: "2026-03-05",
      possibleMatches: 0,
    },
  });
  // Checked by hand, as a receiver would.
  const id = message!.headers["webhook-id"]!;
  const at = message!.headers["webhook-timestamp"]!;
  expect(at).toBe(String(h.clock.now / 1000));
  expect(message!.headers["webhook-signature"]).toBe(
    "v1," +
      createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64"))
        .update(`${id}.${at}.${message!.body}`)
        .digest("base64"),
  );
  expect(h.webhooks.status()).toMatchObject({
    waiting: 0,
    error: null,
    lastSentAt: "2026-03-10T12:00:00.000Z",
  });
});

test("a charge still on its way, or with no webhook, sends nothing", async () => {
  const h = harness();
  h.schedule();
  await h.webhooks.check();
  expect(h.sent).toHaveLength(0);
  expect(
    h.db.prepare("SELECT count(*) FROM webhook_events").pluck().get(),
  ).toBe(0);
  const later = harness();
  await later.webhooks.connect(URL_);
  later.schedule("Metro Power", "2026-03-07");
  await later.webhooks.check();
  expect(later.sent).toHaveLength(0);
  later.clock.now += 24 * HOUR;
  await later.webhooks.check();
  expect(later.sent).toHaveLength(1);
});

test("a message that fails is tried again later, as the same message", async () => {
  const h = harness();
  await h.webhooks.connect(URL_);
  h.schedule();
  h.receiver.answer = async () => new Response("no", { status: 500 });
  await h.webhooks.check();
  expect(h.webhooks.status()).toMatchObject({
    waiting: 1,
    error: "It answered 500.",
    lastSentAt: null,
  });
  h.clock.now += MINUTE - 1;
  await h.webhooks.check();
  expect(h.sent).toHaveLength(1);
  h.receiver.answer = async () => {
    throw new TypeError("fetch failed");
  };
  h.clock.now += 1;
  await h.webhooks.check();
  expect(h.sent).toHaveLength(2);
  expect(h.webhooks.status()!.error).toBe("It could not be reached.");
  // The second wait is longer.
  h.clock.now += 4 * MINUTE;
  await h.webhooks.check();
  expect(h.sent).toHaveLength(2);
  h.receiver.answer = async () => new Response(null, { status: 204 });
  h.clock.now += MINUTE;
  await h.webhooks.check();
  expect(h.sent).toHaveLength(3);
  expect(new Set(h.sent.map((m) => m.headers["webhook-id"])).size).toBe(1);
  expect(h.webhooks.status()).toMatchObject({ waiting: 0, error: null });
  // It never gives up: past the last step it goes on every six hours.
  h.schedule("Metro Power");
  h.receiver.answer = async () => new Response(null, { status: 302 });
  for (let i = 0; i < 12; i++) {
    await h.webhooks.check();
    h.clock.now += 6 * HOUR;
  }
  expect(h.sent).toHaveLength(15);
  // And no sooner than that.
  await h.webhooks.check();
  h.clock.now += 6 * HOUR - 1;
  await h.webhooks.check();
  expect(h.sent).toHaveLength(16);
  h.clock.now += 1;
  await h.webhooks.check();
  expect(h.sent).toHaveLength(17);
});

test("a message still waiting says what is true when it gets through", async () => {
  const h = harness();
  await h.webhooks.connect(URL_);
  const charge = h.schedule();
  h.receiver.answer = async () => new Response(null, { status: 503 });
  await h.webhooks.check();
  const amount = (cents: number) =>
    h.db
      .prepare("UPDATE scheduled_charges SET amount_cents=? WHERE id=?")
      .run(cents, charge.id);
  amount(-9_000);
  h.receiver.answer = async () => new Response();
  h.clock.now += MINUTE;
  await h.webhooks.check();
  expect(h.sent.map((m) => m.event.data.amountCents)).toEqual([8_450, 9_000]);
  // Once told, a change to it is not told again.
  amount(-9_500);
  h.clock.now += 24 * HOUR;
  await h.webhooks.check();
  expect(h.sent).toHaveLength(2);
});

test("a charge settled before its message got through is not told", async () => {
  const h = harness();
  await h.webhooks.connect(URL_);
  const charge = h.schedule();
  h.receiver.answer = async () => new Response(null, { status: 503 });
  await h.webhooks.check();
  h.db
    .prepare("UPDATE scheduled_charges SET status='skipped' WHERE id=?")
    .run(charge.id);
  h.receiver.answer = async () => new Response();
  h.clock.now += HOUR;
  await h.webhooks.check();
  expect(h.sent).toHaveLength(1);
  expect(h.webhooks.status()).toMatchObject({ waiting: 0, error: null });
});

test("a charge that is missed a second time is told a second time", async () => {
  const h = harness();
  await h.webhooks.connect(URL_);
  const charge = h.schedule();
  const due = (date: string) =>
    h.db
      .prepare("UPDATE scheduled_charges SET due_date=? WHERE id=?")
      .run(date, charge.id);
  await h.webhooks.check();
  due("2026-03-20");
  await h.webhooks.check();
  h.clock.now += 14 * 24 * HOUR;
  await h.webhooks.check();
  expect(h.sent.map((m) => m.event.data.dueDate)).toEqual([
    "2026-03-05",
    "2026-03-20",
  ]);
  expect(h.sent[0]!.headers["webhook-id"]).not.toBe(
    h.sent[1]!.headers["webhook-id"],
  );
});

test("silence from a bank that wasn't asked since is no missed charge", async () => {
  const h = harness();
  await h.webhooks.connect(URL_);
  // Its time ran out at the end of the 8th, and the bank was last read then.
  const bank = h.bank("active", "2026-03-08T23:00:00.000Z");
  h.schedule();
  await h.webhooks.check();
  expect(h.sent).toHaveLength(0);
  bank.set("broken", "2026-03-09T01:00:00.000Z");
  await h.webhooks.check();
  expect(h.sent).toHaveLength(0);
  bank.set("active", "2026-03-09T01:00:00.000Z");
  await h.webhooks.check();
  expect(h.sent).toHaveLength(1);
  // The bank going quiet afterwards does not make it news again.
  bank.set("broken");
  await h.webhooks.check();
  bank.set("active", "2026-03-10T11:00:00.000Z");
  await h.webhooks.check();
  expect(h.sent).toHaveLength(1);
});

test("a bank read before midnight where the user lives was read that day", async () => {
  const h = harness();
  h.zone.hours = -5;
  await h.webhooks.connect(URL_);
  // 8 pm on the 8th there, though already the 9th in UTC.
  const bank = h.bank("active", "2026-03-09T01:00:00.000Z");
  h.schedule();
  await h.webhooks.check();
  expect(h.sent).toHaveLength(0);
  bank.set("active", "2026-03-09T05:00:00.000Z");
  await h.webhooks.check();
  expect(h.sent).toHaveLength(1);
});

test("a retry waits while the charge's bank has gone quiet", async () => {
  const h = harness();
  const bank = h.bank("active", "2026-03-09T12:00:00.000Z");
  await h.webhooks.connect(URL_);
  h.schedule();
  h.receiver.answer = async () => new Response(null, { status: 500 });
  await h.webhooks.check();
  expect(h.sent).toHaveLength(1);
  bank.set("broken", "2026-03-09T12:00:00.000Z");
  h.clock.now += 2 * HOUR;
  await h.webhooks.check();
  expect(h.sent).toHaveLength(1);
  bank.set("active", new Date(h.clock.now).toISOString());
  h.receiver.answer = async () => new Response();
  await h.webhooks.check();
  expect(h.sent).toHaveLength(2);
  expect(h.sent[1]!.event.type).toBe("charge.missed");
});

test("what passes while another message is on its way is not told", async () => {
  const h = harness();
  await h.webhooks.connect(URL_);
  h.schedule("Harbor Water");
  h.schedule("Metro Power");
  h.receiver.answer = async () => {
    h.db.prepare("UPDATE scheduled_charges SET status='skipped'").run();
    return new Response();
  };
  await h.webhooks.check();
  expect(h.sent).toHaveLength(1);
});

test("one that fails does not hold up the others", async () => {
  const h = harness();
  await h.webhooks.connect(URL_);
  h.schedule("Harbor Water");
  h.schedule("Metro Power");
  h.receiver.answer = async () =>
    new Response(null, { status: h.sent.length === 1 ? 400 : 204 });
  await h.webhooks.check();
  expect(h.sent.map((m) => m.event.data.merchant).sort()).toEqual([
    "Harbor Water",
    "Metro Power",
  ]);
  expect(h.webhooks.status()!.waiting).toBe(1);
});

test("only the charge's own bank is waited for, when it names an account", async () => {
  const h = harness();
  await h.webhooks.connect(URL_);
  const good = h.bank();
  h.bank("active", "2026-03-01T00:00:00.000Z");
  h.bank("disconnected", "2026-01-01T00:00:00.000Z");
  const accountId = h.db
    .prepare(
      "INSERT INTO accounts(kind,name,connection_id) VALUES('checking','Checking',?) RETURNING id",
    )
    .pluck()
    .get(good.id) as string;
  const charge = h.schedule();
  await h.webhooks.check();
  expect(h.sent).toHaveLength(0);
  h.db
    .prepare("UPDATE scheduled_charges SET account_id=? WHERE id=?")
    .run(accountId, charge.id);
  await h.webhooks.check();
  expect(h.sent).toHaveLength(1);
});

test("a bank is told of after a day of trouble, and again after it was well", async () => {
  const h = harness();
  await h.webhooks.connect(URL_);
  const bank = h.bank("broken");
  await h.webhooks.check();
  h.clock.now += 23 * HOUR;
  await h.webhooks.check();
  // Well for a moment: the day starts again.
  bank.set("active");
  await h.webhooks.check();
  bank.set("broken");
  await h.webhooks.check();
  h.clock.now += 2 * HOUR;
  await h.webhooks.check();
  expect(h.sent).toHaveLength(0);
  expect(h.webhooks.status()).toMatchObject({ waiting: 0, error: null });
  h.clock.now += 22 * HOUR;
  await h.webhooks.check();
  await h.webhooks.check();
  expect(h.sent.map((m) => m.event)).toMatchObject([
    {
      type: "connection.broken",
      data: { id: bank.id, name: "Example Bank", reason: "Sign in again." },
    },
  ]);
  bank.set("active");
  await h.webhooks.check();
  bank.set("broken");
  await h.webhooks.check();
  h.clock.now += 24 * HOUR;
  await h.webhooks.check();
  expect(h.sent).toHaveLength(2);
});

test("a round cut short is not counted as sent, and goes again", async () => {
  const h = harness();
  await h.webhooks.connect(URL_);
  h.schedule();
  let arrived!: () => void;
  const reached = new Promise<void>((resolve) => (arrived = resolve));
  let release!: () => void;
  h.receiver.answer = () => {
    arrived();
    return new Promise((resolve) => (release = () => resolve(new Response())));
  };
  const round = h.webhooks.check();
  await reached;
  const stopped = h.webhooks.stop();
  release();
  await Promise.all([round, stopped]);
  expect(
    h.db.prepare("SELECT sent_at FROM webhook_events").pluck().all(),
  ).toEqual([null]);
});

test("over the API: connect, test, remove, and refuse a bad address", async () => {
  const h = harness();
  const { app, db } = withApp({ webhooks: h.webhooks });
  const call = async (method: string, path = "", body?: object) => {
    const answer = await app.request("http://localhost/api/v1/webhook" + path, {
      method,
      headers: JSON_HEADERS,
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: answer.status, body: await answer.json() };
  };
  expect(db).toBeDefined();
  expect((await call("GET")).body).toEqual({ available: true, webhook: null });
  expect((await call("POST", "/test")).status).toBe(409);
  for (const url of [
    "receiver.test/x",
    "ftp://receiver.test/x",
    "file:///etc/passwd",
    "https://me:secret@receiver.test/x",
    "https://me@receiver.test/x",
  ]) {
    const refused = await call("PUT", "", { url });
    expect(refused.status, url).toBe(400);
    expect(refused.body.error.fields.url).toBeTruthy();
  }
  const made = await call("PUT", "", { url: URL_ });
  expect(made.body.secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
  // What the address hides is kept encrypted and never given back.
  const seen = await call("GET");
  expect(seen.body.webhook.address).toBe("http://receiver.test/hooks/money");
  const stored = JSON.stringify(h.db.prepare("SELECT * FROM webhook").all());
  expect(stored).not.toContain("hidden");
  expect(stored).not.toContain(made.body.secret);

  expect((await call("POST", "/test")).body).toEqual({ ok: true, error: null });
  expect(h.sent.at(-1)!.event).toMatchObject({
    type: "webhook.test",
    data: {},
  });
  h.receiver.answer = async () => {
    throw new DOMException("late", "TimeoutError");
  };
  expect((await call("POST", "/test")).body).toEqual({
    ok: false,
    error: "It took too long to answer.",
  });
  expect(h.logs.join()).not.toContain("hidden");

  h.schedule();
  await h.webhooks.check();
  expect((await call("DELETE")).body.webhook).toBeNull();
  expect(
    h.db.prepare("SELECT count(*) FROM webhook_events").pluck().get(),
  ).toBe(0);
});

test("without the service, as with demo data, nothing can be set", async () => {
  const { app } = withApp();
  const status = await app.request("http://localhost/api/v1/webhook", {
    headers: headers(),
  });
  expect(await status.json()).toEqual({ available: false, webhook: null });
  const put = await app.request("http://localhost/api/v1/webhook", {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify({ url: URL_ }),
  });
  expect(put.status).toBe(503);
});
