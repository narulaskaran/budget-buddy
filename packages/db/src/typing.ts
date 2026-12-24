// Saves what the domain's typing rules say about the stored transactions: type,
// reason, transfer pairs, refund links and review flags. The rules live in
// packages/domain. This file decides only which rows a change can have affected.
//
// Triggers (migration 0002) queue every changed row with the values it had, so
// no writer has to remember to say what it did. Three things can spread a change
// beyond the rows themselves:
//
// - Pairing. Only rows of one absolute amount can pair, and only within 5 days.
//   Pairing runs in steps: two passes over gaps of 0 to 5 days, each from the
//   earliest outflow. Within a step an outflow only sees changes at or after its
//   own day less the gap, because earlier ones have already chosen. So a step
//   carries a change back by at most its gap, and all of them by at most
//   2 x (0+1+2+3+4+5) = 30 days. Outflows before that stay locked with the
//   partners they hold. Later ones are paired again, with every inflow they can
//   reach, which may be up to 5 days older than the cut-off.
// - Refunds. Money only comes back from the same account and merchant, is handed
//   out oldest first, and draws on purchases at most 90 days older. So a change
//   dated d can move only refunds dated d or later, in its account and merchant.
//   Earlier refunds keep what they took.
// - Manual pairs. A linked row's partner depends on the other side being there.
//
// Everything else about a row depends on that row alone.
import {
  baseTyping,
  daysBetween,
  mayBeRefunded,
  mayPair,
  mayRefund,
  merchantKey,
  pairRows,
  refundTypings,
  REFUND_WINDOW_DAYS,
  splitsByParent,
  TRANSFER_WINDOW_DAYS,
} from "@budget-buddy/domain";
import type {
  Account,
  Occurrence,
  Split,
  Transaction,
  TransactionType,
  TransferPair,
  Typing,
} from "@budget-buddy/domain";
import { write, type Db } from "./database.ts";
import { PAYMENT } from "./payment-sql.ts";
import { scheduledTaken } from "./scheduled.ts";

/** Past this many changed rows, typing everything is as quick and simpler. */
const FULL_ABOVE = 5000;

/** How far back a change can alter pairs: both passes over gaps of 0 to 5. */
const PAIRING_REACH_DAYS = TRANSFER_WINDOW_DAYS * (TRANSFER_WINDOW_DAYS + 1);

/** True of rows the ledger counts. The view says the same in migration 0002. */
const ACTIVE = `(t.deleted_at IS NULL AND t.voided=0 AND NOT (t.pending=1 AND EXISTS(
 SELECT 1 FROM transactions p WHERE p.pending_transaction_id=t.id
 AND p.deleted_at IS NULL AND p.voided=0 AND p.pending=0)))`;

/** An agent has suggested a category that nobody has answered. */
const SUGGESTED = `EXISTS(SELECT 1 FROM ai_suggestions s WHERE s.transaction_id=t.id
 AND s.deleted_at IS NULL AND s.decision='suggested') AS suggested`;

/** The bank's amount moved away from the parts, and nobody has filed the rest. */
const UNEVEN = `EXISTS(SELECT 1 FROM transaction_splits s WHERE s.transaction_id=t.id
 AND s.deleted_at IS NULL AND s.flagged=1) AS uneven`;

/** The classifier has filled this in, and nobody has said whether it is right. */
const GUESSED = `EXISTS(SELECT 1 FROM guesses g WHERE g.transaction_id=t.id) AS guessed`;

const SELECT = `SELECT t.id, t.account_id, t.date, t.amount_cents, t.merchant,
 t.pending, t.category_id, t.category_source, t.plaid_primary, t.plaid_detailed,
 t.user_type, t.rule_type, t.excluded, t.type, t.type_reason, t.refund_of,
 t.needs_review, t.pending_ask, t.reviewed, t.inherits_category, t.inherited_category_id,
 t.inherited_excluded, t.pair_candidate, ${SUGGESTED}, ${GUESSED}, ${UNEVEN}, ${PAYMENT}, ${ACTIVE} AS active
 FROM transactions t`;
const CANDIDATE_SELECT = `SELECT t.id, t.account_id, t.date, t.amount_cents, t.merchant,
 t.pending, t.category_id, t.category_source, t.plaid_primary, t.plaid_detailed,
 t.user_type, t.rule_type, t.excluded, t.type, t.type_reason, t.refund_of,
 t.needs_review, t.pending_ask, t.reviewed, t.inherits_category, t.inherited_category_id,
 t.inherited_excluded, t.pair_candidate, ${SUGGESTED}, ${GUESSED}, ${UNEVEN}, ${PAYMENT}, 1 AS active
 FROM transactions t`;

/** The stored result of typing one row, in the order of the UPDATE below. */
const DERIVED = [
  "type",
  "type_reason",
  "refund_of",
  "needs_review",
  "inherits_category",
  "inherited_category_id",
  "inherited_excluded",
  "pair_candidate",
] as const;
type Derived = Record<(typeof DERIVED)[number], string | number | null>;

interface Row extends Derived {
  id: string;
  account_id: string;
  date: string;
  amount_cents: number;
  merchant: string;
  pending: number;
  category_id: string | null;
  category_source: string;
  plaid_primary: string | null;
  plaid_detailed: string | null;
  user_type: string | null;
  rule_type: string | null;
  excluded: number;
  pending_ask: number;
  suggested: number;
  guessed: number;
  uneven: number;
  reviewed: number;
  active: number;
  payment: NonNullable<Transaction["payment"]> | null;
}

interface Queued {
  transaction_id: string | null;
  account_id: string;
  merchant: string;
  date: string;
  amount_cents: number;
}

function toDomain(r: Row): Transaction {
  const t: Transaction = {
    id: r.id,
    accountId: r.account_id,
    date: r.date,
    amountCents: r.amount_cents,
    merchant: r.merchant,
    pending: r.pending === 1,
    categoryId: r.category_id,
    categorySource: r.category_source as Transaction["categorySource"],
    excluded: r.excluded === 1,
  };
  if (r.plaid_primary !== null) t.plaidPrimary = r.plaid_primary;
  if (r.plaid_detailed !== null) t.plaidDetailed = r.plaid_detailed;
  if (r.payment !== null) t.payment = r.payment;
  if (r.user_type !== null) t.userType = r.user_type as TransactionType;
  if (r.rule_type !== null) t.ruleType = r.rule_type as TransactionType;
  return t;
}

/** Nobody needs to confirm a guess about these. */
const SETTLED = new Set<string | undefined>([
  undefined,
  "user",
  "rule",
  "card-payment",
  "loan-inflow",
  "transfer-pair",
]);
const CHOSEN = new Set(["user", "rule"]);

/** What to store for a row. A row that no longer counts stores nothing. */
function derived(
  typing: Typing | undefined,
  candidate: boolean,
  row?: Pick<
    Row,
    | "pending_ask"
    | "suggested"
    | "guessed"
    | "uneven"
    | "reviewed"
    | "category_source"
  >,
): Derived {
  const inherits = typing?.inheritedCategoryId !== undefined;
  const asked =
    typing !== undefined &&
    Boolean(row?.pending_ask || row?.suggested || row?.uneven) &&
    !row?.reviewed;
  const unconfirmed =
    row?.guessed === 1 &&
    !SETTLED.has(typing?.reason) &&
    !CHOSEN.has(row.category_source);
  return {
    type: typing?.type ?? null,
    type_reason: typing?.reason ?? null,
    refund_of: typing?.refundOf ?? null,
    needs_review: Number(Boolean(typing?.needsReview) || asked || unconfirmed),
    inherits_category: Number(inherits),
    inherited_category_id: typing?.inheritedCategoryId ?? null,
    inherited_excluded: Number(typing?.inheritedExcluded ?? false),
    pair_candidate: Number(candidate),
  };
}

export interface TypingShared {
  accounts?: Map<string, Account>;
  hidden?: Set<string>;
}

function context(db: Db, shared?: TypingShared) {
  const accounts =
    shared?.accounts ??
    new Map(
      (
        db.prepare("SELECT id,kind,currency FROM accounts").all() as Pick<
          Account,
          "id" | "kind" | "currency"
        >[]
      ).map((a) => [a.id, { ...a, balanceCents: null }]),
    );
  const matched = (
    db
      .prepare(
        `SELECT o.matched_transaction_id
       FROM recurring_occurrences o
       LEFT JOIN recurrings r ON r.id=o.recurring_id
       WHERE o.deleted_at IS NULL AND o.status<>'skipped'
         AND o.matched_transaction_id IS NOT NULL
         AND coalesce(r.amount_cents,0)<=0`,
      )
      .pluck()
      .all() as string[]
  ).concat(scheduledTaken(db));
  const hidden =
    shared?.hidden ??
    new Set(
      db
        .prepare(
          "SELECT c.id FROM categories c JOIN category_groups g ON g.id=c.group_id WHERE c.excluded=1 OR g.excluded=1",
        )
        .pluck()
        .all() as string[],
    );
  // Pairs a person or agent linked. Typing never removes or replaces them, and
  // never pairs either side with anything else.
  const links = db
    .prepare(
      `SELECT p.out_id,p.in_id,
 EXISTS(SELECT 1 FROM transactions t WHERE t.id=p.out_id AND ${ACTIVE})
 AND EXISTS(SELECT 1 FROM transactions t WHERE t.id=p.in_id AND ${ACTIVE}) AS active
 FROM transfer_pairs p WHERE p.deleted_at IS NULL AND p.derived=0`,
    )
    .all() as { out_id: string; in_id: string; active: number }[];
  const linked = new Set<string>();
  const linkOf = new Map<string, string>();
  const partnerOf = new Map<string, string>();
  for (const { out_id, in_id, active } of links) {
    linked.add(out_id).add(in_id);
    linkOf.set(out_id, in_id).set(in_id, out_id);
    if (active) partnerOf.set(out_id, in_id).set(in_id, out_id);
  }
  const recurring = new Set(matched);
  const occurrences = matched.map((id): Occurrence => ({
    id,
    recurringId: id,
    dueDate: "",
    amountCents: 0,
    categoryId: null,
    matchedTransactionId: id,
  }));
  return {
    accounts,
    occurrences,
    recurring,
    hidden,
    linked,
    linkOf,
    partnerOf,
  };
}
type Context = ReturnType<typeof context>;

const isCandidate = (ctx: Context, r: Row): boolean =>
  r.active === 1 &&
  !ctx.linked.has(r.id) &&
  mayPair(toDomain(r), ctx.accounts, ctx.recurring);

const pairsAmong = (ctx: Context, rows: readonly Row[]): TransferPair[] =>
  pairRows(
    {
      accounts: [...ctx.accounts.values()],
      occurrences: ctx.occurrences,
      transactions: [],
    },
    rows.map(toDomain),
  );

const partners = (
  ctx: Context,
  pairs: readonly TransferPair[],
): Map<string, string> => {
  const map = new Map(ctx.partnerOf);
  for (const { outId, inId } of pairs) map.set(outId, inId).set(inId, outId);
  return map;
};

const rowsById = (db: Db, ids: Iterable<string>): Row[] =>
  db
    .prepare(`${SELECT} WHERE t.id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify([...ids])) as Row[];

function splitsOfRows(db: Db, ids: readonly string[] | null) {
  if (ids !== null && ids.length === 0) return new Map<string, Split[]>();
  const raw = (
    ids === null || ids.length > 256
      ? db
          .prepare(
            `SELECT id,transaction_id transactionId,category_id categoryId,
 amount_cents amountCents,excluded,flagged FROM transaction_splits
 WHERE deleted_at IS NULL`,
          )
          .all()
      : db
          .prepare(
            `SELECT id,transaction_id transactionId,category_id categoryId,
 amount_cents amountCents,excluded,flagged FROM transaction_splits
 WHERE deleted_at IS NULL AND transaction_id IN (SELECT value FROM json_each(?))`,
          )
          .all(JSON.stringify(ids))
  ) as (Omit<Split, "excluded" | "flagged"> & {
    excluded: number;
    flagged: number;
  })[];
  const want = ids === null || ids.length <= 256 ? null : new Set(ids);
  const splits: Split[] = [];
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i]!;
    if (want && !want.has(s.transactionId)) continue;
    splits.push({
      id: s.id,
      transactionId: s.transactionId,
      categoryId: s.categoryId,
      amountCents: s.amountCents,
      excluded: Boolean(s.excluded),
      flagged: Boolean(s.flagged),
    });
  }
  return splitsByParent(splits);
}

/**
 * Makes the derived pairs touching `scope` (all of them when null) equal
 * `wanted`. Returns the rows whose partner changed and the number of writes.
 */
function savePairs(
  db: Db,
  wanted: readonly TransferPair[],
  scope: ReadonlySet<string> | null,
) {
  const select =
    "SELECT id,out_id,in_id FROM transfer_pairs WHERE deleted_at IS NULL AND derived=1";
  // A large change set is cheaper to filter in memory than to pass as JSON.
  const stored = (
    scope === null || scope.size > 500
      ? (
          db.prepare(select).all() as {
            id: string;
            out_id: string;
            in_id: string;
          }[]
        ).filter(
          (p) => scope === null || scope.has(p.out_id) || scope.has(p.in_id),
        )
      : db
          .prepare(
            `${select} AND out_id IN (SELECT value FROM json_each(@ids))
 UNION ${select} AND in_id IN (SELECT value FROM json_each(@ids))`,
          )
          .all({ ids: JSON.stringify([...scope]) })
  ) as { id: string; out_id: string; in_id: string }[];
  const key = (out: string, into: string) => `${out} ${into}`;
  const keep = new Set(wanted.map((p) => key(p.outId, p.inId)));
  const have = new Set(stored.map((p) => key(p.out_id, p.in_id)));
  const changed = new Set<string>();
  let writes = 0;
  const remove = db.prepare(
    "UPDATE transfer_pairs SET deleted_at=datetime('now') WHERE id=?",
  );
  // Removals first, so that a freed row can take its new partner.
  for (const p of stored) {
    if (keep.has(key(p.out_id, p.in_id))) continue;
    remove.run(p.id);
    changed.add(p.out_id).add(p.in_id);
    writes += 1;
  }
  const adding = wanted.filter((p) => !have.has(key(p.outId, p.inId)));
  if (adding.length > 32) {
    db.prepare(
      `INSERT INTO transfer_pairs(out_id,in_id,derived)
       SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'), 1
       FROM json_each(?)`,
    ).run(JSON.stringify(adding.map((p) => [p.outId, p.inId])));
  } else {
    const add = db.prepare(
      "INSERT INTO transfer_pairs(out_id,in_id,derived) VALUES(?,?,1)",
    );
    for (const p of adding) add.run(p.outId, p.inId);
  }
  for (const p of adding) changed.add(p.outId).add(p.inId);
  writes += adding.length;
  return { changed, writes };
}

/** Writes the rows whose stored result differs. */
function saveRows(db: Db, rows: Iterable<[Row, Derived]>): number {
  const pending: [string, Derived][] = [];
  for (const [row, next] of rows) {
    if (DERIVED.every((c) => row[c] === next[c])) continue;
    pending.push([row.id, next]);
  }
  if (pending.length <= 32) {
    const update = db.prepare(
      `UPDATE transactions SET ${DERIVED.map((c) => c + "=?").join(",")} WHERE id=?`,
    );
    for (const [id, next] of pending)
      update.run(...DERIVED.map((c) => next[c]), id);
    return pending.length;
  }
  const groups = new Map<string, { next: Derived; ids: string[] }>();
  for (const [id, next] of pending) {
    const key = DERIVED.map((c) => String(next[c])).join("\0");
    const group = groups.get(key);
    if (group) group.ids.push(id);
    else groups.set(key, { next, ids: [id] });
  }
  const updateGroup = db.prepare(
    `UPDATE transactions SET ${DERIVED.map((c) => c + "=?").join(",")}
     WHERE id IN (SELECT value FROM json_each(?))`,
  );
  for (const { next, ids } of groups.values()) {
    updateGroup.run(...DERIVED.map((c) => next[c]), JSON.stringify(ids));
  }
  return pending.length;
}

function typeEverything(db: Db, shared?: TypingShared): number {
  const ctx = context(db, shared);
  const rows = db.prepare(SELECT).all() as Row[];
  const domain: Transaction[] = [];
  const candidateRows: Transaction[] = [];
  const candidates = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.active !== 1) continue;
    const t = toDomain(r);
    domain.push(t);
    if (!ctx.linked.has(t.id) && mayPair(t, ctx.accounts, ctx.recurring)) {
      candidates.add(t.id);
      candidateRows.push(t);
    }
  }
  const pairs = pairRows(
    {
      accounts: [...ctx.accounts.values()],
      occurrences: ctx.occurrences,
      transactions: [],
    },
    candidateRows,
  );
  const partner = partners(ctx, pairs);
  const typings = new Map<string, Typing>();
  const purchases: Transaction[] = [];
  const inflows: Transaction[] = [];
  for (let i = 0; i < domain.length; i++) {
    const t = domain[i]!;
    const typing = baseTyping(
      t,
      ctx.accounts,
      ctx.recurring,
      partner.get(t.id),
    );
    typings.set(t.id, typing);
    if (mayBeRefunded(t, typing)) purchases.push(t);
    else if (mayRefund(t, typing)) inflows.push(t);
  }
  const refunds = inflows.length
    ? refundTypings(inflows, purchases, splitsOfRows(db, null), ctx.hidden)
    : new Map<string, Typing>();
  return (
    savePairs(db, pairs, null).writes +
    saveRows(
      db,
      rows.map((r) => [
        r,
        derived(
          refunds.get(r.id) ?? typings.get(r.id),
          candidates.has(r.id),
          r,
        ),
      ]),
    )
  );
}

const shiftDateStmtCache = new WeakMap<
  Db,
  { get(...params: unknown[]): unknown }
>();
const shiftDate = (db: Db, date: string, days: number): string => {
  let stmt = shiftDateStmtCache.get(db);
  if (!stmt) {
    stmt = db.prepare("SELECT date(?, ?)").pluck() as {
      get(...params: unknown[]): unknown;
    };
    shiftDateStmtCache.set(db, stmt);
  }
  return stmt.get(date, `${days} days`) as string;
};

/**
 * The rows that could pair differently: for each amount a changed candidate has
 * or had, later candidates of that amount, leaving earlier locked pairs alone.
 */
function pairingRows(
  db: Db,
  amounts: ReadonlyMap<number, ReadonlySet<string>>,
  changed: ReadonlyMap<string, Row>,
  candidates: ReadonlySet<string>,
): Row[] {
  if (amounts.size === 0) return [];
  const later = db.prepare(
    `${CANDIDATE_SELECT} WHERE t.pair_candidate=1 AND abs(t.amount_cents)=@amount
 AND t.date>=@reach AND (t.date>=@from OR t.amount_cents>0)`,
  );
  const byId = db.prepare(`${CANDIDATE_SELECT} WHERE t.id=?`);
  // Changed rows count with their new values, not the stored candidacy.
  const fresh = new Map<number, Row[]>();
  for (const id of candidates) {
    const row = changed.get(id)!;
    const amount = Math.abs(row.amount_cents);
    const list = fresh.get(amount);
    if (list) list.push(row);
    else fresh.set(amount, [row]);
  }
  const windows: { amount: number; from: string; rows: Row[] }[] = [];
  const probeIds = new Set<string>(changed.keys());
  for (const [amount, seeds] of amounts) {
    let earliest: string | undefined;
    for (const s of seeds)
      if (earliest === undefined || s < earliest) earliest = s;
    const from = shiftDate(db, earliest!, -PAIRING_REACH_DAYS);
    const reach = shiftDate(db, from, -TRANSFER_WINDOW_DAYS);
    const rows = later.all({ amount, from, reach }) as Row[];
    for (let i = 0; i < rows.length; i++) probeIds.add(rows[i]!.id);
    windows.push({ amount, from, rows });
  }
  // Only pairs whose in_id is in changed or a window can ever lock a row we inspect.
  const lockedByAmount = new Map<
    number,
    { in_id: string; out_id: string; date: string }[]
  >();
  if (probeIds.size > 0) {
    const locked = db
      .prepare(
        `SELECT p.in_id, p.out_id, o.date, abs(o.amount_cents) amount
         FROM transfer_pairs p JOIN transactions o ON o.id=p.out_id
         WHERE p.deleted_at IS NULL AND p.in_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify([...probeIds])) as {
      in_id: string;
      out_id: string;
      date: string;
      amount: number;
    }[];
    for (let i = 0; i < locked.length; i++) {
      const p = locked[i]!;
      const list = lockedByAmount.get(p.amount);
      if (list) list.push(p);
      else lockedByAmount.set(p.amount, [p]);
    }
  }
  const found: Row[] = [];
  for (const { amount, from, rows } of windows) {
    const held = new Map<string, string>();
    for (const p of lockedByAmount.get(amount) ?? []) {
      if (p.date < from) held.set(p.in_id, p.out_id);
    }
    // A changed row cannot stay locked to an earlier partner.
    for (const id of changed.keys()) {
      const out = held.get(id);
      if (out === undefined) continue;
      held.delete(id);
      if (!changed.has(out)) found.push(byId.get(out) as Row);
    }
    const own = fresh.get(amount) ?? [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (!changed.has(row.id) && !held.has(row.id)) found.push(row);
    }
    for (let i = 0; i < own.length; i++) {
      const row = own[i]!;
      if (row.date >= from && !held.has(row.id)) found.push(row);
    }
  }
  return found;
}

interface Group {
  accountId: string;
  merchant: string;
  /** The earliest date a change to this group carries. */
  from: string;
}

/** Re-hands out refunds in each touched group, from its earliest change on. */
function regroupRefunds(
  db: Db,
  ctx: Context,
  groups: ReadonlyMap<string, Group>,
  overlay: ReadonlyMap<string, { row: Row; typing: Typing | undefined }>,
) {
  const rows = new Map<string, Row>();
  if (groups.size === 0)
    return { inflows: rows, refunds: new Map<string, Typing>() };
  const accountsFrom = new Map<string, string>();
  const byAccount = new Map<string, Map<string, Group>>();
  for (const group of groups.values()) {
    const { accountId, merchant, from } = group;
    const earliest = accountsFrom.get(accountId);
    if (earliest === undefined || from < earliest)
      accountsFrom.set(accountId, from);
    let mMap = byAccount.get(accountId);
    if (!mMap) {
      mMap = new Map();
      byAccount.set(accountId, mMap);
    }
    mMap.set(merchant, group);
  }
  const load = db.prepare(
    `${CANDIDATE_SELECT} WHERE t.account_id=? AND t.type='regular'
 AND t.date>=coalesce(date(?,'-${REFUND_WINDOW_DAYS} days'),'')`,
  );
  const changed = new Map<string, Row[]>();
  for (const { row, typing } of overlay.values()) {
    if (typing?.type !== "regular") continue;
    const list = changed.get(row.account_id);
    if (list) list.push(row);
    else changed.set(row.account_id, [row]);
  }

  const merchantCache = new Map<string, string>();
  const normMerchant = (raw: string): string => {
    let key = merchantCache.get(raw);
    if (key === undefined) {
      key = merchantKey(raw);
      merchantCache.set(raw, key);
    }
    return key;
  };

  const inflows: Transaction[] = [];
  const inflowGroups = new Set<Group>();
  const purchaseEntries: { t: Transaction; group: Group }[] = [];
  const taken = new Map<string, number>();
  for (const [accountId, from] of accountsFrom) {
    const mMap = byAccount.get(accountId)!;
    const stored = load.all(accountId, from) as Row[];
    const extra = changed.get(accountId) ?? [];
    const processRow = (row: Row, fromOverlay: boolean) => {
      const group = mMap.get(normMerchant(row.merchant));
      if (!group) return;
      // What typing already knows about the row: new for a changed one.
      const typing: Typing = fromOverlay
        ? overlay.get(row.id)!.typing!
        : {
            type: "regular",
            reason: row.type_reason as Typing["reason"],
            needsReview: false,
          };
      if (
        row.date < group.from &&
        daysBetween(row.date, group.from) > REFUND_WINDOW_DAYS
      )
        return;
      const t = toDomain(row);
      if (mayBeRefunded(t, typing)) purchaseEntries.push({ t, group });
      else if (mayRefund(t, typing)) {
        if (row.date >= group.from) {
          inflows.push(t);
          inflowGroups.add(group);
          rows.set(row.id, row);
        } else if (typeof row.refund_of === "string") {
          taken.set(
            row.refund_of,
            (taken.get(row.refund_of) ?? 0) + row.amount_cents,
          );
        }
      }
    };
    for (let i = 0; i < stored.length; i++) {
      const row = stored[i]!;
      if (!overlay.has(row.id)) processRow(row, false);
    }
    for (let i = 0; i < extra.length; i++) processRow(extra[i]!, true);
  }
  if (!inflows.length)
    return { inflows: rows, refunds: new Map<string, Typing>() };
  const purchases: Transaction[] = [];
  for (let i = 0; i < purchaseEntries.length; i++) {
    const entry = purchaseEntries[i]!;
    if (inflowGroups.has(entry.group)) purchases.push(entry.t);
  }
  const refunds = refundTypings(
    inflows,
    purchases,
    splitsOfRows(
      db,
      purchases.map((t) => t.id),
    ),
    ctx.hidden,
    taken,
  );
  return { inflows: rows, refunds };
}

function typeChanges(
  db: Db,
  queue: readonly Queued[],
  shared?: TypingShared,
): number {
  const ctx = context(db, shared);
  const entries = new Map<string, Queued[]>();
  for (const entry of queue) {
    const id = entry.transaction_id!;
    const list = entries.get(id);
    if (list) list.push(entry);
    else entries.set(id, [entry]);
  }
  const changed = new Map(
    rowsById(db, entries.keys()).map((r) => [r.id, r] as const),
  );
  // A linked row loses or regains its partner when the other side does.
  const linkedIds = [...changed.keys()]
    .map((id) => ctx.linkOf.get(id))
    .filter((id): id is string => id !== undefined && !changed.has(id));
  for (const row of rowsById(db, linkedIds)) changed.set(row.id, row);

  // 1. Pairing.
  const candidates = new Set<string>();
  const amounts = new Map<number, Set<string>>();
  const seed = (cents: number, date: string) => {
    const amount = Math.abs(cents);
    const set = amounts.get(amount);
    if (set) set.add(date);
    else amounts.set(amount, new Set([date]));
  };
  for (const row of changed.values()) {
    const now = isCandidate(ctx, row);
    if (now) candidates.add(row.id);
    // Neither a candidate before nor now: pairing cannot have noticed it.
    if (!now && row.pair_candidate !== 1) continue;
    seed(row.amount_cents, row.date);
    for (const e of entries.get(row.id) ?? []) seed(e.amount_cents, e.date);
  }
  // A row that is gone altogether leaves only what it was.
  for (const [id, list] of entries)
    if (!changed.has(id)) for (const e of list) seed(e.amount_cents, e.date);
  let pairs: TransferPair[] = [];
  let saved: { changed: Set<string>; writes: number } = {
    changed: new Set<string>(),
    writes: 0,
  };
  if (amounts.size > 0) {
    const pairing = pairingRows(db, amounts, changed, candidates);
    pairs = pairsAmong(ctx, pairing);
    const scope = new Set([...pairing.map((r) => r.id), ...changed.keys()]);
    saved = savePairs(db, pairs, scope);
  }

  // 2. Every row whose own facts or partner changed.
  const repartnered = [...saved.changed].filter((id) => !changed.has(id));
  const affected = [...changed.values(), ...rowsById(db, repartnered)];
  const partner = partners(ctx, pairs);
  const overlay = new Map(
    affected.map((row) => {
      const typing =
        row.active === 1
          ? baseTyping(
              toDomain(row),
              ctx.accounts,
              ctx.recurring,
              partner.get(row.id),
            )
          : undefined;
      return [row.id, { row, typing }] as const;
    }),
  );

  // 3. Refunds, wherever a row was or now is a purchase or possible refund.
  const groups = new Map<string, Group>();
  const touch = (accountId: string, merchant: string, date: string) => {
    const name = merchantKey(merchant);
    const key = JSON.stringify([accountId, name]);
    const group = groups.get(key);
    if (!group) groups.set(key, { accountId, merchant: name, from: date });
    else if (date < group.from) group.from = date;
  };
  for (const { row, typing } of overlay.values()) {
    if (row.type !== "regular" && typing?.type !== "regular") continue;
    touch(row.account_id, row.merchant, row.date);
    for (const e of entries.get(row.id) ?? [])
      touch(e.account_id, e.merchant, e.date);
  }
  for (const [id, list] of entries)
    if (!changed.has(id))
      for (const e of list) touch(e.account_id, e.merchant, e.date);
  const { inflows, refunds } = regroupRefunds(db, ctx, groups, overlay);

  const results = new Map<string, [Row, Derived]>();
  for (const { row, typing } of overlay.values()) {
    results.set(row.id, [
      row,
      derived(
        refunds.get(row.id) ?? typing,
        row.active === 1 && candidates.has(row.id),
        row,
      ),
    ]);
  }
  // Changed rows got their candidacy above; rows that only changed partner and
  // refunds further on keep theirs.
  for (const id of repartnered)
    results.get(id)![1].pair_candidate = overlay.get(id)!.row.pair_candidate;
  for (const [id, row] of inflows) {
    if (overlay.has(id)) continue;
    const typing = refunds.get(id) ?? {
      type: "regular",
      reason: "default",
      needsReview: true,
    };
    results.set(id, [row, derived(typing, row.pair_candidate === 1, row)]);
  }
  return saved.writes + saveRows(db, results.values());
}

export interface Retyped {
  /** Everything was typed, not just what changed. */
  full: boolean;
  /** Rows written: transactions and transfer pairs. */
  written: number;
}

/**
 * Brings stored typing up to date with what has changed since it last ran. Call
 * it in the same transaction as the change. Writes only rows whose result
 * differs, never a user's choice of type or category, and never `reviewed`.
 * `full` types everything from scratch.
 */
export function retype(
  db: Db,
  options: { full?: boolean; shared?: TypingShared } = {},
): Retyped {
  return write(db, () => {
    const waiting = db
      .prepare(
        "SELECT count(*) AS entries, count(*) - count(transaction_id) AS everything, count(DISTINCT transaction_id) AS ids FROM typing_queue",
      )
      .get() as { entries: number; everything: number; ids: number };
    if (!options.full && !waiting.entries) return { full: false, written: 0 };
    const full = Boolean(
      options.full || waiting.everything || waiting.ids > FULL_ABOVE,
    );
    const written = full
      ? typeEverything(db, options.shared)
      : typeChanges(
          db,
          db.prepare("SELECT * FROM typing_queue").all() as Queued[],
          options.shared,
        );
    // Last, so that it also drops what saving the pairs queued.
    db.prepare("DELETE FROM typing_queue").run();
    db.prepare(
      "UPDATE transactions SET pending_ask=0 WHERE pending_ask=1 AND reviewed=1",
    ).run();
    return { full, written };
  });
}
