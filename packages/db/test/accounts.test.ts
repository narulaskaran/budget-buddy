import { expect, test } from "vitest";
import { setup } from "./helpers.ts";
import {
  createManualAccount,
  getAccount,
  listAccountGroups,
  listAccounts,
  setManualBalance,
  updateAccount,
} from "../src/accounts.ts";
import { listBalances, netWorthHistory, netWorthNow } from "../src/balances.ts";
import { listHoldings, listInvestmentTransactions } from "../src/holdings.ts";
import { undo } from "../src/audit.ts";

const today = "2026-03-10";

function connect(db: ReturnType<typeof setup>["db"]) {
  return db
    .prepare("INSERT INTO connections(environment) VALUES('mock') RETURNING id")
    .pluck()
    .get() as string;
}

test("groups accounts by kind and shows unknown, utilisation and as-of", () => {
  const { db } = setup();
  db.prepare(
    "INSERT INTO accounts(kind,name,balance_cents,available_balance_cents,credit_limit_cents,as_of,currency) VALUES('checking','Household',200000,180000,NULL,'2026-03-09','USD')",
  ).run();
  db.prepare(
    "INSERT INTO accounts(kind,name,balance_cents,credit_limit_cents,as_of,currency) VALUES('credit','Card',-200000,800000,'2026-03-08','USD')",
  ).run();
  db.prepare(
    "INSERT INTO accounts(kind,name,balance_cents,currency) VALUES('savings','Old',NULL,'USD')",
  ).run();
  const grouped = listAccountGroups(db);
  expect(grouped.groups.map((group) => group.kind)).toEqual([
    "checking",
    "savings",
    "credit",
  ]);
  const card = grouped.groups.find((group) => group.kind === "credit")!
    .items[0]!;
  expect(card.utilisation).toBe(0.25);
  expect(card.asOf).toBe("2026-03-08");
  const unknown = grouped.groups.find((group) => group.kind === "savings")!
    .items[0]!;
  expect(unknown.balanceCents).toBeNull();
  expect(grouped.notice.unknownAccountIds).toEqual([unknown.id]);
  expect(grouped.notice.foreignCurrencies).toBe(false);
});

test("rename keeps the bank name, hide leaves lists, close keeps history", () => {
  const { db } = setup();
  const connectionId = connect(db);
  const id = db
    .prepare(
      "INSERT INTO accounts(connection_id,provider_id,kind,name,balance_cents,as_of) VALUES(?,'acct-1','checking','Standard Checking',50000,'2026-03-01') RETURNING id",
    )
    .pluck()
    .get(connectionId) as string;
  db.prepare(
    "INSERT INTO balance_snapshots(account_id,date,balance_cents) VALUES(?,'2026-03-01',50000)",
  ).run(id);
  db.prepare(
    "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,'2026-03-02',-1200,'Market','Market')",
  ).run(id);

  const renamed = updateAccount(db, id, { userName: "Bills" }, today);
  expect(renamed.account.name).toBe("Standard Checking");
  expect(renamed.account.userName).toBe("Bills");
  expect(renamed.account.displayName).toBe("Bills");

  updateAccount(db, id, { hidden: true }, today);
  expect(listAccounts(db, { limit: 50 }).items).toHaveLength(0);
  expect(
    listAccounts(db, { limit: 50, includeHidden: true }).items,
  ).toHaveLength(1);

  updateAccount(db, id, { hidden: false, closed: true }, today);
  const closed = getAccount(db, id);
  expect(closed.closedDate).toBe(today);
  expect(closed.balanceCents).toBe(50000);
  expect(listBalances(db, id, {}).items).toHaveLength(1);
  expect(
    db
      .prepare("SELECT COUNT(*) FROM transactions WHERE account_id=?")
      .pluck()
      .get(id),
  ).toBe(1);

  updateAccount(db, id, { closed: false }, today);
  expect(getAccount(db, id).closedDate).toBeNull();

  undo(db, { actor: "user" }, renamed.batch);
  expect(getAccount(db, id).userName).toBeNull();
});

test("manual accounts can be debts, dated, edited and closed", () => {
  const { db } = setup();
  const created = createManualAccount(
    db,
    {
      kind: "loan",
      name: "Car note",
      balanceCents: -1500000,
      asOf: "2026-01-15",
    },
    today,
  );
  expect(created.account.manual).toBe(true);
  expect(created.account.hidden).toBe(false);
  expect(created.account.balanceCents).toBe(-1500000);
  setManualBalance(db, created.account.id, {
    date: "2026-02-01",
    balanceCents: -1400000,
  });
  expect(getAccount(db, created.account.id).balanceCents).toBe(-1400000);
  expect(listBalances(db, created.account.id, {}).items).toEqual([
    { date: "2026-01-15", balanceCents: -1500000, estimated: false },
    { date: "2026-02-01", balanceCents: -1400000, estimated: false },
  ]);
  updateAccount(
    db,
    created.account.id,
    { name: "Car loan", closed: true },
    today,
  );
  expect(getAccount(db, created.account.id).closedDate).toBe(today);
  expect(netWorthNow(db).totalCents).toBe(-1400000);
});

test("bank balances cannot be overwritten by a user edit", () => {
  const { db } = setup();
  const connectionId = connect(db);
  const id = db
    .prepare(
      "INSERT INTO accounts(connection_id,provider_id,kind,name,balance_cents) VALUES(?,'acct-1','checking','Bank',12345) RETURNING id",
    )
    .pluck()
    .get(connectionId) as string;
  expect(() => updateAccount(db, id, { name: "Hacked" }, today)).toThrow(
    /Bank data/,
  );
  expect(() =>
    setManualBalance(db, id, { date: today, balanceCents: 1 }),
  ).toThrow(/Bank data/);
  expect(getAccount(db, id).name).toBe("Bank");
  expect(getAccount(db, id).balanceCents).toBe(12345);
});

test("net worth uses latest known balances, marks estimates, joins and currencies", () => {
  const { db } = setup();
  const checking = db
    .prepare(
      "INSERT INTO accounts(kind,name,balance_cents,as_of,currency) VALUES('checking','Cash',300000,'2026-03-03','USD') RETURNING id",
    )
    .pluck()
    .get() as string;
  const card = db
    .prepare(
      "INSERT INTO accounts(kind,name,balance_cents,as_of,currency) VALUES('credit','Card',-50000,'2026-03-03','USD') RETURNING id",
    )
    .pluck()
    .get() as string;
  const brokerage = db
    .prepare(
      "INSERT INTO accounts(kind,name,balance_cents,as_of,currency) VALUES('investment','Brokerage',1000000,'2026-03-03','USD') RETURNING id",
    )
    .pluck()
    .get() as string;
  const foreign = db
    .prepare(
      "INSERT INTO accounts(kind,name,balance_cents,as_of,currency) VALUES('checking','Wallet',64000,'2026-03-01','EUR') RETURNING id",
    )
    .pluck()
    .get() as string;
  const unknown = db
    .prepare(
      "INSERT INTO accounts(kind,name,currency) VALUES('savings','Unknown','USD') RETURNING id",
    )
    .pluck()
    .get() as string;
  db.prepare(
    "INSERT INTO balance_snapshots(account_id,date,balance_cents,estimated) VALUES(?,?,?,?)",
  ).run(checking, "2026-03-01", 200000, 1);
  db.prepare(
    "INSERT INTO balance_snapshots(account_id,date,balance_cents,estimated) VALUES(?,?,?,?)",
  ).run(card, "2026-03-01", -50000, 0);
  db.prepare(
    "INSERT INTO balance_snapshots(account_id,date,balance_cents,estimated) VALUES(?,?,?,?)",
  ).run(brokerage, "2026-03-03", 1000000, 0);
  db.prepare(
    "INSERT INTO balance_snapshots(account_id,date,balance_cents,estimated) VALUES(?,?,?,?)",
  ).run(foreign, "2026-03-01", 64000, 0);

  const now = netWorthNow(db);
  expect(now.totalCents).toBe(300000 - 50000 + 1000000);
  expect(now.byKind).toEqual({
    checking: 300000,
    credit: -50000,
    investment: 1000000,
  });
  expect(now.foreignAccountIds).toEqual([foreign]);
  expect(now.unknownAccountIds).toEqual([unknown]);
  expect(now.notice).toMatch(/other currencies/);

  const history = netWorthHistory(db, {
    from: "2026-03-01",
    to: "2026-03-03",
    interval: "day",
    today,
  });
  expect(history.points.map((point) => point.date)).toEqual([
    "2026-03-01",
    "2026-03-02",
    "2026-03-03",
  ]);
  expect(history.points[0]!.totalCents).toBe(200000 - 50000);
  expect(history.points[0]!.estimated).toBe(true);
  expect(history.points[1]!.totalCents).toBe(200000 - 50000);
  expect(history.points[2]!.totalCents).toBe(300000 - 50000 + 1000000);
  expect(history.points[2]!.joinedAccountIds).toEqual([brokerage]);
  const later = netWorthHistory(db, {
    from: "2026-03-02",
    to: "2026-03-02",
    interval: "day",
    today,
  });
  expect(later.points).toHaveLength(1);
  expect(later.points[0]!.totalCents).toBe(200000 - 50000);
  expect(later.points[0]!.joinedAccountIds).toEqual([]);
  expect(history.points[0]!.joinedAccountIds.sort()).toEqual(
    [checking, card, foreign].sort(),
  );

  const weekly = netWorthHistory(db, {
    from: "2026-03-01",
    to: "2026-03-03",
    interval: "week",
    today,
  });
  expect(weekly.points.map((point) => point.date)).toEqual([
    "2026-03-01",
    "2026-03-03",
  ]);
  expect(weekly.points[1]!.joinedAccountIds).toEqual([brokerage]);
});

test("holdings stay off net worth, blank missing fields, and combine on request", () => {
  const { db } = setup();
  const connectionId = connect(db);
  const first = db
    .prepare(
      "INSERT INTO accounts(connection_id,provider_id,kind,name,balance_cents,currency) VALUES(?,'inv-1','investment','Brokerage',1000000,'USD') RETURNING id",
    )
    .pluck()
    .get(connectionId) as string;
  const second = db
    .prepare(
      "INSERT INTO accounts(connection_id,provider_id,kind,name,balance_cents,currency) VALUES(?,'inv-2','investment','IRA',500000,'USD') RETURNING id",
    )
    .pluck()
    .get(connectionId) as string;
  const security = db
    .prepare(
      "INSERT INTO securities(connection_id,provider_id,name,ticker,currency) VALUES(?,'sec-1','Index Fund','DEMOX','USD') RETURNING id",
    )
    .pluck()
    .get(connectionId) as string;
  db.prepare(
    "INSERT INTO holding_snapshots(account_id,date,security_id,quantity,price_cents,value_cents,cost_basis_cents) VALUES(?,'2026-03-01',?,'10',10000,100000,80000)",
  ).run(first, security);
  db.prepare(
    "INSERT INTO holding_snapshots(account_id,date,security_id,quantity,price_cents,value_cents,cost_basis_cents) VALUES(?,'2026-03-09',?,'12',11000,132000,100000)",
  ).run(first, security);
  db.prepare(
    "INSERT INTO holding_snapshots(account_id,date,security_id,quantity,price_cents,value_cents,cost_basis_cents) VALUES(?,'2026-03-09',?,'3',11000,33000,30000)",
  ).run(second, security);

  const latest = listHoldings(db, { accountId: first });
  expect(latest.items).toHaveLength(1);
  expect(latest.items[0]!.date).toBe("2026-03-09");
  expect(latest.items[0]!.costBasisCents).toBe(100000);
  expect(latest.items[0]!.gainCents).toBe(32000);

  const blank = db
    .prepare(
      "INSERT INTO accounts(connection_id,provider_id,kind,name,balance_cents,currency) VALUES(?,'inv-3','investment','Taxable',100,'USD') RETURNING id",
    )
    .pluck()
    .get(connectionId) as string;
  db.prepare(
    "INSERT INTO holding_snapshots(account_id,date,security_id,quantity,price_cents,value_cents,cost_basis_cents) VALUES(?,'2026-03-09',?,'1',100,100,NULL)",
  ).run(blank, security);
  expect(listHoldings(db, { accountId: blank }).items[0]!.gainCents).toBeNull();

  const combined = listHoldings(db, { combined: true });
  expect(combined.items).toHaveLength(1);
  expect(combined.items[0]!.quantity).toBe("16");
  expect(combined.items[0]!.valueCents).toBe(165100);
  expect(combined.items[0]!.costBasisCents).toBeNull();

  db.prepare(
    "UPDATE holding_snapshots SET cost_basis_cents=90 WHERE account_id=?",
  ).run(blank);
  const priced = listHoldings(db, { combined: true });
  expect(priced.items[0]!.costBasisCents).toBe(130090);
  expect(priced.items[0]!.gainCents).toBe(35010);

  expect(netWorthNow(db).totalCents).toBe(1500100);
});

test("investment transactions stay off the spending list", () => {
  const { db } = setup();
  const connectionId = connect(db);
  const account = db
    .prepare(
      "INSERT INTO accounts(connection_id,provider_id,kind,name,currency) VALUES(?,'inv-1','investment','Brokerage','USD') RETURNING id",
    )
    .pluck()
    .get(connectionId) as string;
  db.prepare(
    "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,'2026-03-02',-2500,'Market','Market')",
  ).run(account);
  db.prepare(
    "INSERT INTO investment_transactions(account_id,connection_id,provider_id,date,amount_cents,action) VALUES(?,?,'inv-tx-1','2026-03-04',-25000,'buy')",
  ).run(account, connectionId);
  const listed = listInvestmentTransactions(db, { limit: 10 });
  expect(listed.items).toHaveLength(1);
  expect(listed.items[0]!.amountCents).toBe(-25000);
  expect(listed.items[0]!.action).toBe("buy");
});

test("rejects impossible dates and fractional cents", () => {
  const { db } = setup();
  expect(() =>
    createManualAccount(
      db,
      { kind: "cash", name: "Wallet", balanceCents: 10.5, asOf: today },
      today,
    ),
  ).toThrow(/highlighted/);
  expect(() =>
    createManualAccount(
      db,
      { kind: "property", name: "Home", balanceCents: 1, asOf: "2026-02-29" },
      today,
    ),
  ).toThrow(/highlighted/);
});

test("five years of daily balances for 20 accounts stay under 50 ms", () => {
  const { db } = setup();
  const insertAccount = db.prepare(
    "INSERT INTO accounts(kind,name,balance_cents,as_of,currency) VALUES('checking',?,?,?,'USD')",
  );
  const insertSnap = db.prepare(
    "INSERT INTO balance_snapshots(account_id,date,balance_cents,estimated) VALUES(?,?,?,0)",
  );
  const ids: string[] = [];
  db.transaction(() => {
    for (let i = 0; i < 20; i++) {
      insertAccount.run("Account " + i, 1000 + i, "2026-03-10");
    }
  })();
  const accounts = db
    .prepare("SELECT id FROM accounts")
    .pluck()
    .all() as string[];
  ids.push(...accounts);
  db.transaction(() => {
    for (const id of ids) {
      let date = "2021-03-11";
      for (let day = 0; day < 365 * 5; day++) {
        insertSnap.run(id, date, 1000);
        date = nextDay(date);
      }
    }
  })();
  netWorthHistory(db, { interval: "day", today, to: today });
  netWorthHistory(db, { interval: "day", today, to: today });
  const started = performance.now();
  const history = netWorthHistory(db, {
    interval: "day",
    today,
    to: today,
  });
  const elapsed = performance.now() - started;
  expect(history.points.length).toBeGreaterThan(1800);
  expect(elapsed).toBeLessThan(50);
});

function nextDay(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + 1))
    .toISOString()
    .slice(0, 10);
}
