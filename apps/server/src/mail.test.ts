// Venmo's emails from sign-in to the named bank line, over a Google that
// answers from memory.
import { gmail } from "@budget-buddy/connectors";
import { createRule } from "@budget-buddy/db/rules";
import {
  getTransaction,
  listTransactions,
  patchTransaction,
} from "@budget-buddy/db/transactions";
import { afterSync } from "@budget-buddy/db/after-sync";
import { expect, test } from "vitest";
import {
  cashOut,
  fakeGoogle,
  paid,
  received,
  type FakeEmail,
} from "../../../packages/connectors/test/gmail/fake.ts";
import { createMail } from "./mail.ts";
import { headers, withApp } from "./test-app.ts";

const TODAY = "2026-03-10";
const JSON_HEADERS = {
  ...headers(),
  origin: "http://localhost",
  "content-type": "application/json",
};

function harness(emails: FakeEmail[] = []) {
  const google = fakeGoogle(emails);
  const clock = { now: Date.parse(TODAY + "T12:00:00Z") };
  const logs: string[] = [];
  const waits: number[] = [];
  const wait = async (ms: number) => {
    waits.push(ms);
  };
  const base = withApp();
  const mail = createMail({
    db: base.db,
    key: base.key,
    timeZone: "UTC",
    gmail: gmail({ fetch: google.fetch, wait }),
    wait,
    now: () => clock.now,
    log: (line) => logs.push(line),
  });
  const { db } = base;
  const account = db
    .prepare(
      "INSERT INTO accounts(kind,name) VALUES('checking','Checking') RETURNING id",
    )
    .pluck()
    .get() as string;
  return {
    ...base,
    google,
    mail,
    clock,
    logs,
    waits,
    line(
      date: string,
      amountCents: number,
      extra: { pending?: number; replaces?: string; merchant?: string } = {},
    ) {
      const { pending = 0, replaces = null, merchant = "Venmo" } = extra;
      return db
        .prepare(
          `INSERT INTO transactions(account_id,date,amount_cents,merchant,description,pending,pending_transaction_id)
 VALUES(?,?,?,?,'VENMO PAYMENT 0000',?,?) RETURNING id`,
        )
        .pluck()
        .get(account, date, amountCents, merchant, pending, replaces) as string;
    },
    sync: (...ids: string[]) =>
      afterSync(db, { transactionIds: ids, merchants: [] }, TODAY),
    async connect() {
      const { url } = mail.begin(google.client);
      await mail.finish(google.agree(url));
      await mail.check();
    },
    one: (id: string) => getTransaction(db, id),
    found: (search: string) =>
      listTransactions(db, { search }, { limit: 50 }).items.map((t) => t.id),
  };
}

const at = (day: string, hour = 12) => `2026-${day}T${hour}:00:00Z`;

test("connecting names past payments, and new ones after that", async () => {
  const h = harness([
    paid("1", at("02-10"), "Alex Example", 42, "Dinner"),
    paid("2", at("02-20"), "Robin Sample", 15, "Taxi", "balance"),
    // Left alone: neither signed nor money moving.
    { ...paid("3", at("02-11"), "Eve Example", 77, "Rent"), results: [] },
    {
      id: "4",
      at: at("02-12"),
      subject: "Your March history",
      html: "<p>Hi</p>",
    },
  ]);
  const dinner = h.line("2026-02-12", -4200);
  const forged = h.line("2026-02-12", -7700);
  await h.connect();
  expect(h.one(dinner)).toMatchObject({
    merchant: "Venmo · Transfer",
    merchantSource: "provider",
    bankNote: "Alex Example: Dinner",
    notes: null,
    venmo: { payment: { person: "Alex Example", note: "Dinner" }, choices: [] },
  });
  expect(h.one(forged)).toMatchObject({ merchant: "Venmo", venmo: null });
  expect(h.mail.status().mailbox).toMatchObject({
    address: "sam@example.com",
    unsigned: 1,
    error: null,
  });
  // Search finds the person and what it was for.
  const own = h.one(dinner).venmo!.parts[0]!.transactionId;
  expect(h.found("alex")).toEqual([dinner, own]);
  expect(h.found("dinner")).toEqual([dinner, own]);

  // A line and its email can come in either order.
  const taxi = h.line("2026-03-09", -900);
  h.sync(taxi);
  expect(h.one(taxi).venmo).toBeNull();
  h.google.emails.push(paid("5", at("03-08"), "Robin Sample", 9, "Tea"));
  const before = h.google.calls.length;
  await h.mail.check();
  expect(h.one(taxi).bankNote).toBe("Robin Sample: Tea");
  // Only the new email is opened.
  expect(
    h.google.calls.slice(before).filter((c) => /messages\/./.test(c)),
  ).toEqual(["GET gmail.googleapis.com/gmail/v1/users/me/messages/5"]);
  h.google.emails.push(paid("6", at("03-09"), "Alex Example", 8, "Snacks"));
  await h.mail.check();
  const snacks = h.line("2026-03-10", -800);
  h.sync(snacks);
  expect(h.one(snacks)).toMatchObject({
    merchant: "Venmo · Transfer",
    bankNote: "Alex Example: Snacks",
  });
  // Only four facts are kept of any email.
  const kept = JSON.stringify(
    h.db.prepare("SELECT * FROM venmo_payments").all(),
  );
  expect(kept).not.toMatch(/<|subject|You paid|EXAMPLE BANK|Eve/);
});

test("what the user or a rule set stays, and nothing changes on a second run", async () => {
  const h = harness([
    paid("1", at("02-10"), "Alex Example", 42, "Dinner"),
    paid("2", at("02-14"), "Robin Sample", 15, "Taxi"),
  ]);
  const mine = h.line("2026-02-12", -4200);
  const ruled = h.line("2026-02-15", -1500);
  const tag = h.db
    .prepare("INSERT INTO tags(name) VALUES('Rides') RETURNING id")
    .pluck()
    .get() as string;
  patchTransaction(h.db, mine, { merchant: "Birthday", notes: "My note" });
  for (const conditions of [
    { all: [{ field: "note", op: "contains", value: "taxi" }] },
    { all: [{ field: "merchant", op: "contains", value: "robin" }] },
  ] as const)
    createRule(h.db, {
      name: "Rides",
      conditions: { all: [...conditions.all] },
      actions:
        conditions.all[0].field === "note"
          ? { tags: [tag] }
          : { merchant: "Shared ride" },
    });
  await h.connect();
  expect(h.one(mine)).toMatchObject({
    merchant: "Birthday",
    notes: "My note",
    bankMerchant: "Venmo · Transfer",
    bankNote: "Alex Example: Dinner",
  });
  // Rules read who and what for on the payment itself.
  const ride = h.one(ruled).venmo!.parts[0]!.transactionId!;
  expect(h.one(ride)).toMatchObject({
    merchant: "Shared ride",
    merchantSource: "rule",
    bankMerchant: "Venmo · Robin Sample",
    tags: [{ name: "Rides" }],
  });
  const all = () => [
    h.db.prepare("SELECT * FROM transactions ORDER BY id").all(),
    h.db.prepare("SELECT * FROM venmo_matches ORDER BY 1").all(),
  ];
  const before = all();
  h.sync();
  h.sync(mine, ruled);
  expect(all()).toEqual(before);
  // The user's name for the line is its payment's, and can be let go of on both.
  const birthday = h.one(mine).venmo!.parts[0]!.transactionId!;
  expect(h.one(birthday).merchant).toBe("Birthday");
  patchTransaction(h.db, birthday, { merchant: null });
  expect(h.one(birthday).merchant).toBe("Venmo · Alex Example");
  patchTransaction(h.db, mine, { merchant: null });
  expect(h.one(mine).merchant).toBe("Venmo · Transfer");
  // The bank names it anew; the next sync says who again.
  h.db.prepare("UPDATE transactions SET merchant='VENMO' WHERE id=?").run(mine);
  h.sync(mine);
  expect(h.one(mine).merchant).toBe("Venmo · Transfer");
});

test("a transfer to the bank says what it is made of", async () => {
  const h = harness([
    received("1", at("02-01"), "Alex Example", 100, "Rent"),
    cashOut("2", at("02-02"), 100),
    received("3", at("02-03"), "Alex Example", 30, "Lunch"),
    received("4", at("02-04"), "Robin Sample", 20, ""),
    paid("5", at("02-05"), "Kit Example", 10, "Coffee", "balance"),
    cashOut("6", at("02-06"), 40),
    received("7", at("02-08"), "Kit Example", 5, "Tea"),
    cashOut("8", at("02-09"), 90),
  ]);
  const [whole, mixed, unclear] = [
    h.line("2026-02-04", 10000),
    h.line("2026-02-09", 4000),
    h.line("2026-02-11", 9000),
  ];
  await h.connect();
  expect(h.one(whole)).toMatchObject({
    merchant: "Venmo · Cash out",
    bankNote: "Alex Example: Rent",
    venmo: { exact: true, parts: [{ person: "Alex Example" }] },
  });
  expect(h.one(mixed)).toMatchObject({
    merchant: "Venmo · Cash out",
    bankNote: "Alex Example: Lunch, Robin Sample",
    venmo: {
      exact: true,
      parts: [
        { person: "Alex Example", amountCents: 3000 },
        { person: "Robin Sample", amountCents: 2000 },
        { person: "Kit Example", kind: "paid", amountCents: 1000 },
      ],
    },
  });
  expect(h.one(unclear).venmo).toMatchObject({ exact: false });
});

test("several that fit go in order, and the user's answer holds for the posted line", async () => {
  const h = harness([
    paid("1", at("03-02"), "Alex Example", 20, "Dinner"),
    paid("2", at("03-02", 15), "Robin Sample", 20, "Taxi"),
  ]);
  const [a, b] = [
    h.line("2026-03-03", -2000, { pending: 1 }),
    h.line("2026-03-04", -2000),
  ];
  await h.connect();
  // Two of one size go in order. The payments count by themselves either way.
  expect([a, b].map((id) => h.one(id).bankNote)).toEqual([
    "Alex Example: Dinner",
    "Robin Sample: Taxi",
  ]);
  const choose = (id: string, paymentId: string | null) =>
    h.app.request(`/api/v1/transactions/${id}/venmo`, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ paymentId }),
    });
  const [first, second] = [a, b].map((id) => h.one(id).venmo!.payment);
  expect((await choose(a, second!.id)).status).toBe(200);
  // Settling one settles the other.
  expect(h.one(a).bankNote).toBe("Robin Sample: Taxi");
  expect(h.one(b).bankNote).toBe("Alex Example: Dinner");
  expect((await choose(b, second!.id)).status).toBe(409);
  expect((await choose(b, "missing")).status).toBe(404);

  const posted = h.line("2026-03-04", -2000, { replaces: a });
  h.sync(posted);
  expect(h.one(posted).bankNote).toBe("Robin Sample: Taxi");

  expect((await choose(b, null)).status).toBe(200);
  expect(h.one(b)).toMatchObject({
    merchant: "Venmo",
    bankNote: null,
    venmo: { payment: null, declined: true, choices: [{ id: first!.id }] },
  });
  h.sync(b);
  expect(h.one(b).merchant).toBe("Venmo");
  expect((await choose(b, first!.id)).status).toBe(200);
  expect(h.one(b).bankNote).toBe("Alex Example: Dinner");
});

test("taking a payment from another line puts that line's name back", async () => {
  const h = harness([paid("1", at("03-02"), "Alex Example", 20, "Dinner")]);
  const guessed = h.line("2026-03-03", -2000);
  await h.connect();
  expect(h.one(guessed).merchant).toBe("Venmo · Transfer");
  const right = h.line("2026-03-04", -2000);
  h.sync(right);
  // One payment is one line, and the first to show it keeps it.
  expect(h.one(right)).toMatchObject({ merchant: "Venmo", venmo: null });
  const put = (id: string, paymentId: string | null) =>
    h.app.request(`/api/v1/transactions/${id}/venmo`, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ paymentId }),
    });
  const { payment } = h.one(guessed).venmo!;
  expect((await put(right, payment!.id)).status).toBe(200);
  expect(h.one(right).merchant).toBe("Venmo · Transfer");
  expect(h.one(guessed)).toMatchObject({
    merchant: "Venmo",
    bankNote: null,
    venmo: null,
  });
});

test("keys are encrypted, never said, and gone after disconnecting", async () => {
  const h = harness([paid("1", at("02-10"), "Alex Example", 42, "Dinner")]);
  const dinner = h.line("2026-02-12", -4200);
  const said: string[] = [];
  const ask = async (method: string, path: string, body?: object) => {
    const response = await h.app.request("/api/v1/mail" + path, {
      method,
      headers: JSON_HEADERS,
      ...(body && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!path.endsWith("/sign-in")) said.push(text);
    return { status: response.status, body: JSON.parse(text) };
  };
  expect((await ask("GET", "")).body).toEqual({
    available: false,
    checking: false,
    mailbox: null,
  });
  const app = withApp({ mail: h.mail });
  h.app = app.app;
  expect((await ask("POST", "/sign-in", {})).status).toBe(400);
  const { url } = (await ask("POST", "/sign-in", h.google.client)).body;
  expect(
    (await ask("POST", "/sign-in/finish", { address: "http://localhost/" }))
      .body.error.message,
  ).toContain("no answer from Google");
  expect(
    (await ask("POST", "/sign-in/finish", { address: h.google.agree(url) }))
      .status,
  ).toBe(200);
  await h.mail.check();
  expect(h.one(dinner).bankNote).toBe("Alex Example: Dinner");
  const stored = JSON.stringify(h.db.prepare("SELECT * FROM mailbox").all());
  const secret = /secret-example|refresh-example|access-example|code-example/;
  expect(stored).not.toMatch(secret);

  // Withdrawn at Google: it says so and stops asking.
  h.google.signOut();
  await h.mail.check();
  expect((await ask("GET", "")).body.mailbox).toMatchObject({
    signInAgain: true,
  });
  // The saved client signs in again, and carries on where it was.
  const again = (await ask("POST", "/sign-in", {})).body.url;
  await ask("POST", "/sign-in/finish", { address: h.google.agree(again) });
  await h.mail.check();
  expect(h.mail.status().mailbox).toMatchObject({
    signInAgain: false,
    error: null,
  });
  expect(h.google.working()).toBe(1);

  expect((await ask("POST", "/disconnect")).status).toBe(200);
  expect(h.google.working()).toBe(0);
  expect(h.mail.status().mailbox).toBeNull();
  expect(h.one(dinner).merchant).toBe("Venmo · Transfer");
  expect([...said, ...h.logs, ...app.logs].join("\n")).not.toMatch(secret);
});

test("trouble at Google is said plainly and tried again later", async () => {
  const h = harness([paid("1", at("02-10"), "Alex Example", 42, "Dinner")]);
  const dinner = h.line("2026-02-12", -4200);
  h.google.state.apiOff = true;
  const { url } = h.mail.begin(h.google.client);
  await expect(h.mail.finish(h.google.agree(url))).rejects.toThrow(
    "Gmail API is off",
  );
  h.google.state.apiOff = false;
  await h.connect();
  h.google.state.down = true;
  await h.mail.check();
  expect(h.mail.status().mailbox).toMatchObject({
    signInAgain: false,
    error: expect.stringContaining("could not be reached"),
  });
  h.google.state.down = false;
  await h.mail.check();
  expect(h.mail.status().mailbox?.error).toBeNull();
  expect(h.one(dinner).bankNote).toBe("Alex Example: Dinner");
  // An old sign-in page no longer counts.
  const late = h.mail.begin().url;
  h.clock.now += 16 * 60_000;
  await expect(h.mail.finish(h.google.agree(late))).rejects.toThrow("run out");
});

test("a long past is read at a pace, and again when Google is busy", async () => {
  const h = harness(
    Array.from({ length: 60 }, (_, i) =>
      paid(`${i}`, at("02-10"), "Alex Example", 100 + i, `Dinner ${i}`),
    ),
  );
  const last = h.line("2026-02-12", -15_900);
  await h.connect();
  expect(h.one(last).bankNote).toBe("Alex Example: Dinner 59");
  // 60 units an email, and 6,000 a minute: 20 at once, then 5 every 4 seconds.
  expect(h.waits).toEqual(Array(8).fill(4000));

  h.google.emails.push(
    paid("new", at("03-09"), "Alex Example", 42, "Groceries"),
  );
  const groceries = h.line("2026-03-10", -4200);
  h.waits.length = 0;
  h.google.state.busy = 3;
  await h.mail.check();
  expect(h.one(groceries).bankNote).toBe("Alex Example: Groceries");
  expect(h.waits).toHaveLength(3);
  expect(h.waits[2]).toBeGreaterThanOrEqual(4000);

  // It gives up in the end, and says what Google answered.
  h.google.state.busy = 1000;
  await h.mail.check();
  expect(h.mail.status().mailbox?.error).toContain("could not be reached");
  expect(h.logs.at(-1)).toContain('"status":429');
});
