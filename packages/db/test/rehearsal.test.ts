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

test.each([
  ["a cent moves", "UPDATE transactions SET amount_cents=amount_cents+1"],
  ["a row is lost", "DELETE FROM balance_snapshots"],
  ["a note is lost", "UPDATE transactions SET notes=NULL"],
  ["a token changes", "UPDATE access_tokens SET ciphertext='AAAA'"],
])("the rehearsal fails when %s", (_, sql) => {
  expect(() => rehearse([...migrations(), { name: "bad", sql }])).toThrow(
    /after 0000/,
  );
});

test("the rehearsal fails when it has nothing to upgrade", () => {
  expect(() => rehearse(migrations().slice(0, 1))).toThrow("No earlier");
});
