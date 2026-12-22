// A large household for the speed tests: seven years of rows with splits,
// spreading, bills, refunds, pending rows, a foreign account and a review queue.
import type { Db } from "../src/database.ts";
import { retype } from "../src/typing.ts";

const uuid = (kind: number, n: number) =>
  `0190${kind.toString(16).padStart(4, "0")}-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;

export function bigLedger(db: Db, rows: number) {
  const months = 84;
  const run = (sql: string) => db.prepare(sql);
  // Every run makes the same rows, so two versions can be compared.
  let seed = 7;
  const next = (below: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * below);
  };
  const accounts = [0, 1, 2, 3].map((i) => uuid(1, i));
  const categories = Array.from({ length: 60 }, (_, i) => uuid(3, i));
  const bills = Array.from({ length: 40 }, (_, i) => uuid(4, i));
  const ids: string[] = [];
  db.transaction(() => {
    accounts.forEach((id, i) =>
      run("INSERT INTO accounts(id,kind,name,currency) VALUES(?,?,?,?)").run(
        id,
        i === 1 ? "credit" : "checking",
        "Account " + i,
        i === 3 ? "CAD" : "USD",
      ),
    );
    for (let i = 0; i < 6; i++)
      run("INSERT INTO category_groups(id,name) VALUES(?,?)").run(
        uuid(2, i),
        "Group " + i,
      );
    categories.forEach((id, i) => {
      run(
        "INSERT INTO categories(id,name,group_id,rollover_start_month,excluded) VALUES(?,?,?,?,?)",
      ).run(
        id,
        "Category " + i,
        uuid(2, i % 6),
        i < 20 ? "2021-03" : null,
        i === 59 ? 1 : 0,
      );
      if (i < 40)
        run(
          "INSERT INTO budget_baselines(category_id,from_month,amount_cents) VALUES(?,?,?)",
        ).run(id, "2024-03", 50000 + i);
    });
    const insert = run(
      `INSERT INTO transactions(id,account_id,date,amount_cents,merchant,description,
       category_id,category_source,spread_months,pending,excluded,plaid_primary)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    const split = run(
      "INSERT INTO transaction_splits(id,transaction_id,category_id,amount_cents) VALUES(?,?,?,?)",
    );
    for (let i = 0; i < rows; i++) {
      const id = uuid(5, i);
      ids.push(id);
      const month = 2 + Math.floor((i * months) / rows);
      const date = `${2019 + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}-${String(1 + next(28)).padStart(2, "0")}`;
      const cents = i % 41 === 0 ? 1 + next(9000) : -(100 + next(12000));
      const merchant = i % 50 === 0 ? "Maple Market" : "Shop " + next(800);
      const transfer = i % 97 === 0;
      insert.run(
        id,
        accounts[i % 200 === 0 ? 3 : i % 3],
        date,
        cents,
        merchant,
        merchant.toUpperCase() + " " + i,
        i % 45 === 0 ? null : categories[next(60)],
        i % 45 === 0 ? "none" : "provider",
        i % 211 === 0 ? 12 : i % 307 === 0 ? 3 : 1,
        i > rows - 20 ? 1 : 0,
        i % 301 === 0 ? 1 : 0,
        transfer ? (cents < 0 ? "TRANSFER_OUT" : "TRANSFER_IN") : null,
      );
      if (i % 53 === 0 && cents < -1000) {
        split.run(uuid(6, i * 2), id, categories[next(60)], -500);
        split.run(uuid(6, i * 2 + 1), id, categories[next(60)], cents + 500);
      }
    }
    bills.forEach((id, b) => {
      run(
        `INSERT INTO recurrings(id,name,merchant,interval,amount_cents,decision,anchor_day,category_id)
         VALUES(?,?,?,'monthly',?,'confirmed',?,?)`,
      ).run(
        id,
        "Bill " + b,
        "Shop " + b,
        -5000 - b,
        1 + (b % 27),
        categories[b],
      );
      for (let m = 0; m < months; m++) {
        const at = 2 + m;
        const due = `${2019 + Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}-${String(1 + (b % 27)).padStart(2, "0")}`;
        run(
          `INSERT INTO recurring_occurrences(id,recurring_id,due_date,amount_cents,category_id,status,matched_transaction_id)
           VALUES(?,?,?,?,?,?,?)`,
        ).run(
          uuid(7, b * months + m),
          id,
          due,
          -5000 - b,
          categories[b],
          m % 13 === 5 ? "overdue" : "matched",
          m % 13 === 5
            ? null
            : ids[Math.floor((m * rows) / months) + b * 5 + 1],
        );
      }
    });
  })();
  retype(db);
  // A long queue, most of it somebody's plain purchases.
  db.prepare(
    "UPDATE transactions SET needs_review=1 WHERE rowid%25=0 AND deleted_at IS NULL",
  ).run();
  retype(db);
  return { accounts, categories, bills, ids };
}
