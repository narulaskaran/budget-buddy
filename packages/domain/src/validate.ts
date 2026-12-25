// Facts are checked once, where they enter a public calculation, so that nothing
// wrong is silently counted or dropped.
import { dayOfMonth, firstDay } from "./dates.ts";
import { checkCents } from "./money.ts";
import type { Account, Facts, Transaction } from "./types.ts";

function unique(keys: readonly string[], what: string): Set<string> {
  const seen = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) throw new Error(`Duplicate ${what}: ${key}`);
    seen.add(key);
  }
  return seen;
}

const ids = (items: readonly { id: string }[], what: string): Set<string> =>
  unique(
    items.map((item) => item.id),
    `${what} id`,
  );

function known(
  set: ReadonlySet<string>,
  id: string | null,
  what: string,
): void {
  if (id !== null && !set.has(id)) throw new Error(`Unknown ${what}: ${id}`);
}

export function checkAccounts(accounts: readonly Account[]): Set<string> {
  for (const a of accounts) {
    if (a.balanceCents !== null)
      checkCents(a.balanceCents, `Balance of ${a.id}`);
  }
  return ids(accounts, "account");
}

/** What a transaction must satisfy on its own. */
export function checkTransaction(t: Transaction): void {
  dayOfMonth(t.date);
  checkCents(t.amountCents, `Amount of ${t.id}`);
  if (![undefined, 1, 3, 6, 12].includes(t.spreadMonths))
    throw new Error(`Cannot spread ${t.id} over ${t.spreadMonths} months`);
}

export function checkFacts(facts: Facts): void {
  const accounts = checkAccounts(facts.accounts);
  const groups = ids(facts.groups, "group");
  const categories = ids(facts.categories, "category");
  const transactions = ids(facts.transactions, "transaction");
  ids(facts.splits, "split");
  ids(facts.occurrences, "occurrence");
  if (facts.historyStartDate !== undefined) dayOfMonth(facts.historyStartDate);
  if (facts.startDate !== undefined) dayOfMonth(facts.startDate);

  for (const c of facts.categories) known(groups, c.groupId, "group");
  for (const t of facts.transactions) {
    checkTransaction(t);
    known(accounts, t.accountId, "account");
    known(categories, t.categoryId, "category");
  }
  for (const s of facts.splits) {
    checkCents(s.amountCents, `Amount of split ${s.id}`);
    known(transactions, s.transactionId, "transaction");
    known(categories, s.categoryId, "category");
  }
  for (const o of facts.occurrences) {
    dayOfMonth(o.dueDate);
    checkCents(o.amountCents, `Amount of occurrence ${o.id}`);
    // A matched transaction may be missing: the bill is then expected again.
    known(categories, o.categoryId, "category");
  }
  const budgets = [
    ...facts.baselines.map((b) => ({ ...b, month: b.fromMonth, of: "base" })),
    ...facts.overrides.map((o) => ({ ...o, of: "override" })),
  ];
  for (const b of budgets) {
    firstDay(b.month);
    checkCents(b.amountCents, `Budget of ${b.categoryId}`);
    known(categories, b.categoryId, "category");
  }
  unique(
    budgets.map((b) => `${b.of} budget for ${b.categoryId} in ${b.month}`),
    "budget",
  );
  for (const r of facts.rollovers) {
    firstDay(r.startMonth);
    known(categories, r.categoryId, "category");
  }
  unique(
    facts.rollovers.map((r) => r.categoryId),
    "rollover",
  );
}
