import { expect, test } from "vitest";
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
