import { expect, test } from "vitest";
import { rehearse } from "../rehearse-upgrade.ts";
import { migrations } from "../src/storage.ts";

test("every earlier migration upgrades with the same totals", () => {
  const done = rehearse();
  expect(done).toEqual(
    migrations()
      .slice(0, -1)
      .map((step) => step.name),
  );
});

// The ledger view as it is, but with nothing counting as spending.
const view = migrations()
  .flatMap((step) => step.sql.split("--> statement-breakpoint"))
  .map((sql) => sql.slice(sql.indexOf("CREATE VIEW v_ledger_lines")))
  .findLast((sql) => sql.startsWith("CREATE VIEW"))!;
const countsNothing = view.replace(
  /^.* AS counts_as_spending,$/gm,
  "0 AS counts_as_spending,",
);

test.each([
  ["a cent moves", "UPDATE transactions SET amount_cents=amount_cents+1"],
  ["a row is lost", "DELETE FROM balance_snapshots"],
  ["a note is lost", "UPDATE transactions SET notes=NULL"],
  ["a token changes", "UPDATE access_tokens SET ciphertext='AAAA'"],
  [
    "an account's currency changes",
    "UPDATE accounts SET currency='EUR' WHERE kind='credit'",
  ],
  [
    "the person's type changes",
    "UPDATE transactions SET user_type='regular' WHERE user_type='income'",
  ],
  ["a row is voided", "UPDATE transactions SET voided=1 WHERE pending=1"],
  ["the ledger counts nothing", "DROP VIEW v_ledger_lines;" + countsNothing],
])("the rehearsal fails when %s", (_, sql) => {
  expect(() => rehearse([...migrations(), { name: "bad", sql }])).toThrow(
    / after \d{4}_/,
  );
});

test("the rehearsal fails when it has nothing to upgrade", () => {
  expect(() => rehearse(migrations().slice(0, 1))).toThrow("No earlier");
});
