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
import { retype } from "../src/typing.ts";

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

  const renamed = updateAccount(db, id, { userName: "  Bills  " }, today);
  expect(renamed.account.name).toBe("Standard Checking");
  expect(renamed.account.userName).toBe("Bills");
  expect(renamed.account.displayName).toBe("Bills");
  try {
    updateAccount(db, id, { userName: "   " }, today);
    throw new Error("expected userName error");
  } catch (error) {
    expect(error).toMatchObject({ fields: { userName: "Enter a name." } });
  }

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
  updateAccount(db, id, { closed: true }, today);
  updateAccount(db, id, { closedDate: null }, today);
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

test("changing a manual account kind retypes its transactions, and undo restores them", () => {
  const { db } = setup();
  const created = createManualAccount(
    db,
    { kind: "checking", name: "Household" },
    today,
  );
  const tx = db
    .prepare(
      "INSERT INTO transactions(account_id,date,amount_cents,merchant,description) VALUES(?,'2026-03-05',25000,'Payroll','Payroll') RETURNING id",
    )
    .pluck()
    .get(created.account.id) as string;
  retype(db);
  const before = db
    .prepare("SELECT type, type_reason FROM transactions WHERE id=?")
    .get(tx) as { type: string; type_reason: string };
  expect(before.type_reason).not.toBe("loan-inflow");

  const changed = updateAccount(
    db,
    created.account.id,
    { kind: "loan" },
    today,
  );
  expect(
    db.prepare("SELECT type, type_reason FROM transactions WHERE id=?").get(tx),
  ).toEqual({ type: "transfer", type_reason: "loan-inflow" });

  undo(db, { actor: "user" }, changed.batch);
  expect(
    db.prepare("SELECT type, type_reason FROM transactions WHERE id=?").get(tx),
  ).toEqual(before);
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
  expect(history.notice).toMatch(/unknown/);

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

test("history starts on the first known live USD balance", () => {
  const { db } = setup();
  db.prepare(
    "INSERT INTO accounts(kind,name,balance_cents,currency) VALUES('checking','Unknown',NULL,'USD')",
  ).run();
  expect(
    netWorthHistory(db, { interval: "day", today, to: today }).points,
  ).toEqual([]);

  const foreign = db
    .prepare(
      "INSERT INTO accounts(kind,name,balance_cents,as_of,currency) VALUES('checking','Wallet',64000,'2026-01-01','EUR') RETURNING id",
    )
    .pluck()
    .get() as string;
  db.prepare(
    "INSERT INTO balance_snapshots(account_id,date,balance_cents) VALUES(?,'2026-01-01',64000)",
  ).run(foreign);
  const usd = db
    .prepare(
      "INSERT INTO accounts(kind,name,balance_cents,as_of,currency) VALUES('checking','Cash',10000,'2026-01-05','USD') RETURNING id",
    )
    .pluck()
    .get() as string;
  db.prepare(
    "INSERT INTO balance_snapshots(account_id,date,balance_cents) VALUES(?,'2026-01-05',10000)",
  ).run(usd);
  const started = netWorthHistory(db, {
    interval: "day",
    today: "2026-01-05",
    to: "2026-01-05",
  });
  expect(started.from).toBe("2026-01-05");
  expect(started.points.map((point) => point.date)).toEqual(["2026-01-05"]);
  expect(started.points[0]!.totalCents).toBe(10000);

  const gone = db
    .prepare(
      "INSERT INTO accounts(kind,name,balance_cents,as_of,currency,deleted_at) VALUES('checking','Gone',99900,'2025-12-01','USD','2026-01-02') RETURNING id",
    )
    .pluck()
    .get() as string;
  db.prepare(
    "INSERT INTO balance_snapshots(account_id,date,balance_cents) VALUES(?,'2025-12-01',99900)",
  ).run(gone);
  const ignored = netWorthHistory(db, {
    interval: "day",
    today: "2026-01-05",
    to: "2026-01-05",
  });
  expect(ignored.from).toBe("2026-01-05");
  expect(ignored.points[0]!.totalCents).toBe(10000);
});

test("a holding names its account's currency and never adds two together", () => {
  const { db } = setup();
  const connectionId = connect(db);
  const security = db
    .prepare(
      "INSERT INTO securities(connection_id,provider_id,name) VALUES(?,'sec-1','Index Fund') RETURNING id",
    )
    .pluck()
    .get(connectionId);
  for (const currency of ["USD", "CAD"]) {
    const account = db
      .prepare(
        "INSERT INTO accounts(connection_id,provider_id,kind,name,currency) VALUES(?,?,'investment','Brokerage',?) RETURNING id",
      )
      .pluck()
      .get(connectionId, "inv-" + currency, currency);
    db.prepare(
      "INSERT INTO holding_snapshots(account_id,date,security_id,quantity,value_cents) VALUES(?,'2026-03-09',?,'1',1000)",
    ).run(account, security);
  }
  const { items } = listHoldings(db, { combined: true });
  expect(items.map((row) => row.currency).sort()).toEqual(["CAD", "USD"]);
  expect(items.map((row) => row.valueCents)).toEqual([1000, 1000]);
  // The list is keyed by id, so the two rows need their own.
  expect(new Set(items.map((row) => row.id)).size).toBe(2);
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

  db.prepare(
    "UPDATE holding_snapshots SET price_cents=NULL WHERE account_id=?",
  ).run(blank);
  expect(listHoldings(db, { combined: true }).items[0]!.priceCents).toBeNull();

  const tenthsA = db
    .prepare(
      "INSERT INTO accounts(connection_id,provider_id,kind,name,currency) VALUES(?,'inv-4','investment','One','USD') RETURNING id",
    )
    .pluck()
    .get(connectionId) as string;
  const tenthsB = db
    .prepare(
      "INSERT INTO accounts(connection_id,provider_id,kind,name,currency) VALUES(?,'inv-5','investment','Two','USD') RETURNING id",
    )
    .pluck()
    .get(connectionId) as string;
  const frac = db
    .prepare(
      "INSERT INTO securities(connection_id,provider_id,name,ticker,currency) VALUES(?,'sec-2','Fraction Fund','FRAC','USD') RETURNING id",
    )
    .pluck()
    .get(connectionId) as string;
  db.prepare(
    "INSERT INTO holding_snapshots(account_id,date,security_id,quantity,price_cents,value_cents) VALUES(?,'2026-03-09',?,'0.1',100,10)",
  ).run(tenthsA, frac);
  db.prepare(
    "INSERT INTO holding_snapshots(account_id,date,security_id,quantity,price_cents,value_cents) VALUES(?,'2026-03-09',?,'0.2',100,20)",
  ).run(tenthsB, frac);
  const tenths = listHoldings(db, { combined: true }).items.find(
    (row) => row.securityId === frac,
  );
  expect(tenths!.quantity).toBe("0.3");
  expect(tenths!.valueCents).toBe(30);
  // An unknown value is not zero, and hides the gain rather than inventing one.
  db.prepare(
    "UPDATE holding_snapshots SET value_cents=NULL, cost_basis_cents=5 WHERE account_id=?",
  ).run(tenthsA);
  const [unknown] = listHoldings(db, { accountId: tenthsA }).items;
  expect([unknown!.valueCents, unknown!.gainCents]).toEqual([null, null]);
  expect(
    listHoldings(db, { combined: true }).items.find(
      (row) => row.securityId === frac,
    )!.valueCents,
  ).toBeNull();

  db.prepare("UPDATE accounts SET deleted_at='2026-03-10' WHERE id=?").run(
    tenthsB,
  );
  expect(
    listHoldings(db, { combined: true }).items.find(
      (row) => row.securityId === frac,
    )!.quantity,
  ).toBe("0.1");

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

test("net worth stops at today however far ahead it is asked", () => {
  const { db } = setup();
  db.prepare(
    "INSERT INTO accounts(id,kind,name,balance_cents,currency) VALUES(uuid7(),'cash','Wallet',100,'USD')",
  ).run();
  db.prepare(
    "INSERT INTO balance_snapshots(account_id,date,balance_cents) SELECT id,'2026-03-01',100 FROM accounts",
  ).run();
  const ahead = netWorthHistory(db, { to: "9999-12-31", today: "2026-03-09" });
  expect(ahead.to).toBe("2026-03-09");
  expect(ahead.points).toHaveLength(9);
  const [wallet] = db.prepare("SELECT id FROM accounts").pluck().all();
  expect(
    listBalances(db, String(wallet), {
      to: "9999-12-31",
      interval: "day",
      today: "2026-03-09",
    }).items,
  ).toHaveLength(9);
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

test("five years of daily balances for 20 accounts stay under 250 ms", () => {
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
  let elapsed = Infinity;
  let history = netWorthHistory(db, {
    interval: "day",
    today,
    to: today,
  });
  for (let i = 0; i < 3; i++) {
    const started = performance.now();
    history = netWorthHistory(db, {
      interval: "day",
      today,
      to: today,
    });
    elapsed = Math.min(elapsed, performance.now() - started);
  }
  expect(history.points.length).toBeGreaterThan(1800);
  expect(elapsed).toBeLessThan(250);
}, 30_000);

function nextDay(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + 1))
    .toISOString()
    .slice(0, 10);
}

test("net worth splits assets from debts and says what changed", () => {
  const { db } = setup();
  const make = (kind: "checking" | "loan" | "investment", name: string) =>
    createManualAccount(db, { kind, name }, today).account.id;
  const cash = make("checking", "Cash");
  const loan = make("loan", "Loan");
  const funds = make("investment", "Funds");
  const set = (id: string, date: string, balanceCents: number) =>
    setManualBalance(db, id, { date, balanceCents });
  set(cash, "2026-01-01", 100_00);
  set(cash, "2026-03-01", 160_00);
  set(loan, "2026-02-01", -40_00);
  set(loan, "2026-03-05", -30_00);
  set(funds, "2026-02-10", 500_00);

  expect(netWorthNow(db)).toMatchObject({
    totalCents: 630_00,
    assetsCents: 660_00,
    debtsCents: 30_00,
  });
  const { change } = netWorthHistory(db, {
    from: "2026-01-31",
    interval: "month",
    today,
  });
  expect(change).toEqual({
    fromDate: "2026-01-31",
    toDate: today,
    cents: 530_00,
    joinedCents: 460_00,
    joinedAccountIds: [loan, funds],
    byKind: { checking: 60_00, loan: 10_00 },
  });
  expect(
    change!.joinedCents +
      Object.values(change!.byKind).reduce((a, b) => a + b, 0),
  ).toBe(change!.cents);
});

test("one account's history carries a balance into the range", () => {
  const { db } = setup();
  const id = createManualAccount(
    db,
    { kind: "cash", name: "Jar", currency: "EUR" },
    today,
  ).account.id;
  setManualBalance(db, id, { date: "2025-10-05", balanceCents: 200 });
  setManualBalance(db, id, { date: "2026-02-05", balanceCents: 500 });
  const out = listBalances(db, id, {
    from: "2025-12-31",
    interval: "month",
    today,
  });
  expect(out.items.map((p) => [p.date, p.balanceCents])).toEqual([
    ["2025-12-31", 200],
    ["2026-01-31", 200],
    ["2026-02-28", 500],
    [today, 500],
  ]);
  expect(out.change).toEqual({
    fromDate: "2025-12-31",
    toDate: today,
    cents: 300,
  });
});

test("undoing a new manual account takes it out of net worth", () => {
  const { db } = setup();
  const { batch } = createManualAccount(
    db,
    { kind: "property", name: "Cabin", balanceCents: 900_00 },
    today,
  );
  undo(db, { actor: "user" }, batch);
  expect(netWorthNow(db).totalCents).toBe(0);
  expect(listAccountGroups(db).groups).toEqual([]);
});

test("change and history hold at the edges of their range", () => {
  const { db } = setup();
  const make = (name: string, currency = "USD") =>
    createManualAccount(db, { kind: "cash", name, currency }, today).account.id;
  const old = make("Old");
  const fresh = make("Fresh");
  const abroad = make("Abroad", "EUR");
  make("Never");
  const set = (id: string, date: string, balanceCents: number) =>
    setManualBalance(db, id, { date, balanceCents });
  set(old, "2026-01-31", 100);
  set(fresh, today, 50);
  set(abroad, "2026-02-01", -999);

  // There from the first day is not "joined"; arriving on the last day is.
  const { change } = netWorthHistory(db, { from: "2026-01-31", today });
  expect(change).toMatchObject({
    cents: 50,
    joinedCents: 50,
    joinedAccountIds: [fresh],
    byKind: {},
  });
  expect(netWorthNow(db)).toMatchObject({ assetsCents: 150, debtsCents: 0 });

  const history = (id: string, from?: string, to?: string) =>
    listBalances(db, id, { from, to, interval: "month", today });
  // A range that starts before the history starts where the history does.
  expect(history(old, "2025-01-01").change?.fromDate).toBe("2026-01-31");
  expect(history(old).items[0]?.date).toBe("2026-01-31");
  expect(history(old, today).items).toHaveLength(1);
  expect(history(old, "2026-04-01")).toEqual({ items: [], change: null });
  const none = listAccountGroups(db).groups[0]!.items.find(
    (a) => a.name === "Never",
  )!.id;
  expect(history(none)).toEqual({ items: [], change: null });
  expect(() => history("nope")).toThrow("does not exist");
});
