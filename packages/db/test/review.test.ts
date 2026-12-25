import { expect, test } from "vitest";
import { undoBatch } from "../src/transactions.ts";
import { answerReview, listReview } from "../src/review.ts";
import { retype } from "../src/typing.ts";
import { setup } from "./helpers.ts";

test("review lists why a row is waiting and remembers an answer as a rule", () => {
  const { db } = setup();
  const account = db
    .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
    .pluck()
    .get() as string;
  const group = db
    .prepare("INSERT INTO category_groups(name) VALUES('Home') RETURNING id")
    .pluck()
    .get() as string;
  const rent = db
    .prepare(
      "INSERT INTO categories(name,group_id) VALUES('Rent',?) RETURNING id",
    )
    .pluck()
    .get(group) as string;
  db.prepare(
    `INSERT INTO transactions(account_id,date,amount_cents,merchant,category_id,category_source)
 VALUES(?, '2026-02-01', -120000, 'Roommate', ?, 'user')`,
  ).run(account, rent);
  const waiting = db
    .prepare(
      `INSERT INTO transactions(account_id,date,amount_cents,merchant,plaid_primary)
 VALUES(?, '2026-03-01', -120000, 'Roommate', 'TRANSFER_OUT') RETURNING id`,
    )
    .pluck()
    .get(account) as string;
  retype(db);

  const page = listReview(db, { limit: 10 });
  expect(page.items).toHaveLength(1);
  expect(page.items[0]?.id).toBe(waiting);
  expect(page.items[0]?.question).toBe("own-account-or-spending");
  expect(page.items[0]?.why[0]).toMatch(/own account/);
  expect(page.items[0]?.likelyCategories[0]?.id).toBe(rent);

  const answered = answerReview(db, waiting, {
    choice: "spending",
    remember: true,
    categoryId: rent,
  });
  expect(answered.ruleId).toEqual(expect.any(String));
  const rule = db
    .prepare("SELECT name, conditions, actions FROM rules WHERE id=?")
    .get(answered.ruleId) as {
    name: string;
    conditions: string;
    actions: string;
  };
  expect(rule.name).toMatch(/spending in Rent/);
  expect(rule.conditions).toContain(account);
  expect(rule.conditions).toContain('"field":"direction"');
  expect(rule.conditions).toContain('"value":"out"');
  expect(rule.actions).toContain(rent);
  expect(listReview(db, { limit: 10 }).items).toHaveLength(0);
  const row = db
    .prepare(
      "SELECT user_type, category_id, category_source, reviewed FROM transactions WHERE id=?",
    )
    .get(waiting);
  expect(row).toEqual({
    user_type: "regular",
    category_id: rent,
    category_source: "user",
    reviewed: 1,
  });
});

function asked(merchant: string) {
  const { db } = setup();
  const account = db
    .prepare("INSERT INTO accounts(kind) VALUES('checking') RETURNING id")
    .pluck()
    .get() as string;
  const add = (cents: number) => {
    const id = db
      .prepare(
        `INSERT INTO transactions(account_id,date,amount_cents,merchant,description,plaid_primary)
 VALUES(?, '2026-03-01', ?, ?, 'ACH CREDIT 0042', ?) RETURNING id`,
      )
      .pluck()
      .get(
        account,
        cents,
        merchant,
        cents > 0 ? "TRANSFER_IN" : "TRANSFER_OUT",
      ) as string;
    retype(db);
    return id;
  };
  return { db, add };
}

const rulesOf = (db: ReturnType<typeof setup>["db"]) =>
  (
    db
      .prepare(
        "SELECT actions FROM rules WHERE deleted_at IS NULL ORDER BY priority",
      )
      .pluck()
      .all() as string[]
  ).map((actions) => JSON.parse(actions));

test("an answer is remembered once, and a new one has the last word", () => {
  const { db, add } = asked("Payer");
  const rows = [add(100), add(200), add(300), add(400)];
  const say = (at: number, choice: "own-account" | "income") =>
    answerReview(db, rows[at]!, { choice, remember: true }).ruleId;
  const first = say(0, "own-account");
  expect(say(1, "own-account")).toBe(first);
  expect(rulesOf(db)).toEqual([{ type: "transfer" }]);
  expect(say(2, "income")).not.toBe(first);
  // The first rule is there but outranked, so it can't be what is meant.
  expect(say(3, "own-account")).not.toBe(first);
  expect(rulesOf(db)).toEqual([
    { type: "transfer" },
    { type: "income" },
    { type: "transfer" },
  ]);
  expect(
    db
      .prepare("SELECT user_type FROM transactions WHERE id=?")
      .pluck()
      .get(rows[2]),
  ).toBe("income");
});

test("undoing a remembered answer takes its rule away too", () => {
  const { db, add } = asked("Payer");
  const { batch } = answerReview(db, add(100), {
    choice: "own-account",
    remember: true,
  });
  undoBatch(db, batch);
  expect(rulesOf(db)).toEqual([]);
  expect(listReview(db, { limit: 10 }).items).toHaveLength(1);
});

test("a name no rule can go by is refused, and nothing changes", () => {
  const { db, add } = asked("");
  const id = add(100);
  expect(() =>
    answerReview(db, id, { choice: "own-account", remember: true }),
  ).toThrow("A rule can’t be made for that name.");
  expect(listReview(db, { limit: 10 }).items).toHaveLength(1);
  answerReview(db, id, { choice: "own-account" });
  expect(rulesOf(db)).toEqual([]);
});

test("a waiting row says who else the bank names", () => {
  const { db, add } = asked("ACH credit");
  const id = add(100);
  const connection = db
    .prepare(
      "INSERT INTO connections(environment) VALUES('sandbox') RETURNING id",
    )
    .pluck()
    .get();
  const provider = db
    .prepare(
      "INSERT INTO provider_transactions(connection_id,provider_id,payload) VALUES(?,'p1',?) RETURNING id",
    )
    .pluck()
    .get(
      connection,
      JSON.stringify({
        counterparties: [{ name: "ach credit" }, { name: "Example Payroll" }],
      }),
    );
  expect(listReview(db, { limit: 10 }).items[0]!.parties).toEqual([]);
  db.prepare(
    "INSERT INTO transaction_provider_links(transaction_id,provider_transaction_id) VALUES(?,?)",
  ).run(id, provider);
  expect(listReview(db, { limit: 10 }).items[0]).toMatchObject({
    description: "ACH CREDIT 0042",
    parties: ["Example Payroll"],
  });
});
