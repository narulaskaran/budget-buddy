import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { statSync } from "node:fs";
import { expect, test } from "vitest";
import type { Labels } from "../src/labels.ts";
import { askSeed, question, readSeeds, seedLabels } from "../src/seeds.ts";
import { seedStarterCategories } from "../src/starter.ts";
import { setup } from "./helpers.ts";

const row: Labels["open"][number] = {
  id: "t1",
  merchant: "Heron Bank 12345678",
  description: "ACH 99887766",
  bankNote: null,
  amountCents: -1250,
  date: "2026-03-02",
  accountId: "secret-account",
  accountKind: "checking",
  plaidPrimary: "TRANSFER_OUT",
  plaidDetailed: null,
  paid: false,
  type: "transfer",
  categoryId: null,
  typeHint: "transfer",
  categoryHint: null,
};
const categories = [
  { id: "food", name: "Food", groupName: "Everyday" },
  { id: "fun", name: "Fun", groupName: "Everyday" },
];
const reply = (type: string, category: string) => () =>
  Promise.resolve({
    answers: {
      type: { choice: type, probabilities: { [type]: 0.9 } },
      category: { choice: category, probabilities: { [category]: 0.5 } },
    },
    usage: { input_tokens: 7 },
  });

test("sends no long number, date, account or person's name", () => {
  const sent = JSON.stringify(question(row, categories).body);
  expect(sent).toContain("Heron Bank #");
  for (const secret of [
    "12345678",
    "99887766",
    "2026-03",
    "secret-account",
    "t1",
  ])
    expect(sent).not.toContain(secret);
  const friend = {
    ...row,
    paid: true,
    merchant: "A Friend",
    description: "A Friend",
    bankNote: "ramen",
  };
  const payment = JSON.stringify(question(friend, categories).body);
  expect(payment).not.toContain("A Friend");
  expect(payment).toContain("ramen");
});

test("keeps an answer only if it is one of the choices", async () => {
  const good = await askSeed(
    row,
    categories,
    reply("transfer", "Everyday: Fun"),
  );
  expect(good.seed).toEqual({
    id: "t1",
    type: "transfer",
    typeConfidence: 0.9,
    categoryId: "fun",
    categoryConfidence: 0.5,
  });
  await expect(
    askSeed(row, categories, reply("loan", "Everyday: Fun")),
  ).rejects.toThrow("no usable");
  await expect(
    askSeed(row, categories, reply("regular", "Fun")),
  ).rejects.toThrow("no usable");
});

test("a category seed only fills a gap the bank left", () => {
  const seed = {
    typeConfidence: 1,
    categoryConfidence: 0.5,
    categoryId: "fun",
  };
  const seeds = [
    { ...seed, id: "t1", type: "regular" as const },
    { ...seed, id: "t2", type: "transfer" as const },
    { ...seed, id: "t3", type: "regular" as const },
    { ...seed, id: "settled", type: "regular" as const },
  ];
  const open = [
    row,
    { ...row, id: "t2" },
    { ...row, id: "t3", categoryHint: "food" },
  ];
  const found = seedLabels(seeds, { open }, new Map([["fun", "regular"]]), 0.4);
  expect(found.types.map((l) => [l.answer, l.weight])).toEqual([
    ["regular", 0.4],
    ["transfer", 0.4],
    ["regular", 0.4],
  ]);
  expect(found.categories.map((l) => [l.answer, l.weight])).toEqual([
    ["fun", 0.2],
  ]);
  expect(seedLabels(seeds, { open }, new Map(), 0.4).categories).toEqual([]);
});

test("the command saves what it got, and asks only for the rest", async () => {
  const { db } = setup();
  seedStarterCategories(db);
  const account = db
    .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
    .pluck()
    .get();
  for (const merchant of ["One", "Two", "Three"])
    db.prepare(
      "INSERT INTO transactions(account_id,date,amount_cents,merchant) VALUES(?,'2026-03-01',-500,?)",
    ).run(account, merchant);
  let asked = 0,
    refuse = false;
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => {
      asked += 1;
      const { questions } = JSON.parse(text);
      response.statusCode = refuse ? 401 : asked === 1 ? 503 : 200;
      response.end(
        JSON.stringify({
          answers: {
            type: { choice: "regular", probabilities: { regular: 1 } },
            category: {
              choice: Object.keys(questions.category.criteria)[0],
              probabilities: {},
            },
          },
        }),
      );
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const out = join(dirname(db.name), "seeds.json");
  const run = (...more: string[]) =>
    new Promise<{ code: number; text: string }>((done) => {
      const child = execFile(
        process.execPath,
        [join(import.meta.dirname, "../seed-labels.ts"), db.name, out, ...more],
        {
          env: {
            ...process.env,
            DECIDE_API_KEY: "sample-key",
            DECIDE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
          },
        },
        (_error, stdout, stderr) =>
          done({ code: child.exitCode ?? 1, text: stdout + stderr }),
      );
    });
  try {
    expect((await run("2")).code).toBe(0);
    expect(readSeeds(out)).toHaveLength(2);
    expect(statSync(out).mode & 0o777).toBe(0o600);
    refuse = true;
    const failed = await run();
    expect(failed.code).toBe(1);
    expect(failed.text).toContain("HTTP 401");
    expect(failed.text).not.toContain("sample-key");
    expect(readSeeds(out)).toHaveLength(2);
    refuse = false;
    asked = 1;
    expect((await run()).code).toBe(0);
    expect(asked).toBe(2);
    expect(new Set(readSeeds(out).map((s) => s.id)).size).toBe(3);
  } finally {
    await new Promise((done) => server.close(done));
  }
}, 30_000);
