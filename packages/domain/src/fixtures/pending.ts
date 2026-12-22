// Pending-to-posted carry-over when Plaid gives no link between the rows.
import type { Transaction } from "../types.ts";
import type { PendingCase } from "./types.ts";

const pend = (
  id: string,
  amountCents: number,
  extra: Partial<Transaction> = {},
): Transaction => ({
  id,
  accountId: "card",
  date: "2026-03-02",
  amountCents,
  merchant: "Copper Spoon Bistro",
  pending: true,
  categoryId: null,
  ...extra,
});
const post = (
  id: string,
  amountCents: number,
  extra: Partial<Transaction> = {},
): Transaction => ({
  ...pend(id, amountCents),
  pending: false,
  date: "2026-03-04",
  ...extra,
});

const carried = (
  name: string,
  note: string,
  p: Transaction,
  q: Transaction,
): PendingCase => ({
  name,
  note,
  removedPending: [p],
  posted: [q],
  expected: {
    carry: [{ pendingId: p.id, postedId: q.id, via: "match" }],
    ask: [],
    unmatched: [],
  },
});
const refused = (
  name: string,
  note: string,
  p: Transaction,
  q: Transaction,
): PendingCase => ({
  name,
  note,
  removedPending: [p],
  posted: [q],
  expected: { carry: [], ask: [], unmatched: [p.id] },
});

export const pendingCases: PendingCase[] = [
  carried("equal amount", "", pend("p", -4200), post("q", -4200)),
  carried(
    "exactly 30% larger",
    "30% of 100.00 is 30.00.",
    pend("p", -10000),
    post("q", -13000),
  ),
  refused(
    "one cent over 30%",
    "30.01 is over both 30.00 and 5.00.",
    pend("p", -10000),
    post("q", -13001),
  ),
  carried(
    "exactly $5 larger",
    "30% of 10.00 is only 3.00; $5 allows 15.00.",
    pend("p", -1000),
    post("q", -1500),
  ),
  refused(
    "one cent over $5",
    "5.01 is over both 5.00 and 3.00.",
    pend("p", -1000),
    post("q", -1501),
  ),
  refused(
    "smaller outflow",
    "Only a larger outflow or an equal amount carries.",
    pend("p", -4200),
    post("q", -4199),
  ),
  refused(
    "larger inflow",
    "Inflows must be equal.",
    pend("p", 4200),
    post("q", 4300),
  ),
  refused("opposite sign", "", pend("p", -4200), post("q", 4200)),
  carried(
    "ten days later",
    "March 2 + 10 = March 12.",
    pend("p", -4200),
    post("q", -4200, { date: "2026-03-12" }),
  ),
  refused(
    "eleven days later",
    "",
    pend("p", -4200),
    post("q", -4200, { date: "2026-03-13" }),
  ),
  refused(
    "another account",
    "",
    pend("p", -4200),
    post("q", -4200, { accountId: "checking" }),
  ),
  refused(
    "another merchant",
    "",
    pend("p", -4200),
    post("q", -4200, { merchant: "Maple Market" }),
  ),
  {
    name: "provider link wins",
    note: "The named pending row is replaced even though the amount is far off.",
    removedPending: [pend("p", -100)],
    posted: [post("q", -9900, { pendingTransactionId: "p" })],
    expected: {
      carry: [{ pendingId: "p", postedId: "q", via: "link" }],
      ask: [],
      unmatched: [],
    },
  },
  {
    name: "two posted rows compete for one pending row",
    note: "More than one candidate: ask.",
    removedPending: [pend("p", -4200)],
    posted: [post("q1", -4200), post("q2", -5000)],
    expected: {
      carry: [],
      ask: [{ pendingId: "p", candidateIds: ["q1", "q2"] }],
      unmatched: [],
    },
  },
  {
    name: "two pending rows compete for one posted row",
    note: "Each has one candidate, but it is the same one: ask for both.",
    removedPending: [pend("p1", -4200), pend("p2", -4200)],
    posted: [post("q", -4200)],
    expected: {
      carry: [],
      ask: [
        { pendingId: "p1", candidateIds: ["q"] },
        { pendingId: "p2", candidateIds: ["q"] },
      ],
      unmatched: [],
    },
  },
];
