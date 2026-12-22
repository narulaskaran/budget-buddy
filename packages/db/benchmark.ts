// From the repository root with Node 24: node packages/db/benchmark.ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { write } from "./src/database.ts";
import { start } from "./src/storage.ts";
import { search } from "./src/search.ts";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "ledger-benchmark-"));
try {
  const store = start({
    file: join(dir, "timing.db"),
    backups: join(dir, "backups"),
  });
  try {
    const { db } = store;
    const account = db
      .prepare("INSERT INTO accounts(kind) VALUES ('checking') RETURNING id")
      .pluck()
      .get();
    const insert = db.prepare(
      "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,'2026-01-01',?,?,?)",
    );
    console.time("100,000 inserts");
    write(db, () => {
      for (let i = 0; i < 100000; i++)
        insert.run(
          account,
          -123456,
          "Café",
          "Purchase online card payment local market coffee receipt " + i,
        );
    });
    console.timeEnd("100,000 inserts");
    console.time("prefix search");
    const rows = search(db, "cafe purch 98765");
    console.timeEnd("prefix search");
    assert.equal(rows.ids.length, 1);
    for (const query of [
      "cafe",
      "$1,234.56",
      Array(32).fill("c").join(" "),
      "cafe purchase online card payment local market coffee receipt 1234",
    ]) {
      console.time(query);
      assert.equal(search(db, query).ids.length, 100);
      console.timeEnd(query);
    }
  } finally {
    store.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
