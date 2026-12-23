import { describe, expect, it } from "vitest";
import {
  amountFits,
  coveredOccurrences,
  matchScheduled,
  merchantsAlike,
  possibleMatches,
  scheduledState,
  type ScheduledCandidate,
  type ScheduledCharge,
} from "../src/scheduled.ts";

const charge = (over: Partial<ScheduledCharge> = {}): ScheduledCharge => ({
  id: "c1",
  merchant: "Harbor Water",
  amountCents: -8_450,
  dueDate: "2026-03-10",
  accountId: null,
  ...over,
});
const tx = (over: Partial<ScheduledCandidate> = {}): ScheduledCandidate => ({
  id: "t1",
  accountId: "a1",
  date: "2026-03-10",
  amountCents: -8_450,
  merchant: "Harbor Water",
  ...over,
});

describe("scheduledState", () => {
  const base = { dueDate: "2026-03-10", status: "expected" as const };
  it("is expected through the grace and missed one day after it", () => {
    for (const today of ["2026-03-01", "2026-03-10", "2026-03-13"])
      expect(scheduledState({ ...base, today, matched: false })).toBe(
        "expected",
      );
    expect(
      scheduledState({ ...base, today: "2026-03-14", matched: false }),
    ).toBe("missed");
  });
  it("is matched however late, and cancelled before anything else", () => {
    expect(
      scheduledState({ ...base, today: "2026-06-01", matched: true }),
    ).toBe("matched");
    expect(
      scheduledState({
        ...base,
        today: "2026-06-01",
        status: "skipped",
        matched: true,
      }),
    ).toBe("cancelled");
  });
});

describe("merchantsAlike", () => {
  it("ignores case and punctuation", () => {
    expect(merchantsAlike("Harbor Water", "HARBOR-WATER")).toBe(true);
  });
  it("finds a name inside the bank's longer one", () => {
    expect(merchantsAlike("ConEd", "CON ED OF NY AUTOPAY")).toBe(true);
  });
  it("takes a name of four letters inside a longer one, but not three", () => {
    expect(merchantsAlike("Hulu", "HULU 877 8244")).toBe(true);
    expect(merchantsAlike("Abc", "ABCDEF")).toBe(false);
    expect(merchantsAlike("ABCDEF", "Abc")).toBe(false);
    expect(merchantsAlike("ABCDEF", "Abcd")).toBe(true);
  });
  it("needs short names to be equal", () => {
    expect(merchantsAlike("ee", "coffee")).toBe(false);
    expect(merchantsAlike("ee", "EE")).toBe(true);
    expect(merchantsAlike("x", "X")).toBe(true);
  });
  it("is false for nothing and for strangers", () => {
    expect(merchantsAlike("", "")).toBe(false);
    expect(merchantsAlike("!!", "Harbor")).toBe(false);
    expect(merchantsAlike("Harbor Water", "Metro Power")).toBe(false);
  });
});

describe("amountFits", () => {
  it("allows a dollar on a small bill", () => {
    expect(amountFits(-1_000, -1_100)).toBe(true);
    expect(amountFits(-1_000, -1_101)).toBe(false);
  });
  it("allows three percent on a big one", () => {
    expect(amountFits(-100_000, -103_000)).toBe(true);
    expect(amountFits(-100_000, -103_001)).toBe(false);
    expect(amountFits(-100_000, -97_000)).toBe(true);
  });
});

describe("matchScheduled", () => {
  it("matches the same merchant and amount on the day", () => {
    expect(matchScheduled([charge()], [tx()])).toEqual([
      { chargeId: "c1", transactionId: "t1" },
    ]);
  });
  it("takes a debit from five days early to fourteen days late", () => {
    const at = (date: string) => matchScheduled([charge()], [tx({ date })]);
    expect(at("2026-03-05")).toHaveLength(1);
    expect(at("2026-03-04")).toHaveLength(0);
    expect(at("2026-03-24")).toHaveLength(1);
    expect(at("2026-03-25")).toHaveLength(0);
  });
  it("leaves out money coming in, another merchant and another amount", () => {
    expect(matchScheduled([charge()], [tx({ amountCents: 8_450 })])).toEqual(
      [],
    );
    expect(
      matchScheduled([charge()], [tx({ merchant: "Metro Power" })]),
    ).toEqual([]);
    expect(matchScheduled([charge()], [tx({ amountCents: -9_000 })])).toEqual(
      [],
    );
  });
  it("never takes money in or nothing at all, even on a tiny charge", () => {
    const tiny = charge({ amountCents: -50 });
    expect(matchScheduled([tiny], [tx({ amountCents: 50 })])).toEqual([]);
    expect(matchScheduled([tiny], [tx({ amountCents: 0 })])).toEqual([]);
    expect(matchScheduled([tiny], [tx({ amountCents: -50 })])).toHaveLength(1);
  });
  it("prefers the exact amount over one a little under", () => {
    const found = matchScheduled(
      [charge()],
      [tx({ id: "off", amountCents: -8_400 }), tx({ id: "exact" })],
    );
    expect(found).toEqual([{ chargeId: "c1", transactionId: "exact" }]);
  });
  it("reads the bank's description when the merchant is cleaned up", () => {
    const t = tx({ merchant: "Water", description: "HARBOR WATER AUTOPAY" });
    expect(matchScheduled([charge()], [t])).toHaveLength(1);
  });
  it("keeps to the charge's account when it names one", () => {
    expect(matchScheduled([charge({ accountId: "a2" })], [tx()])).toEqual([]);
    expect(matchScheduled([charge({ accountId: "a1" })], [tx()])).toHaveLength(
      1,
    );
  });
  it("uses each side once, the closest amount first", () => {
    const charges = [charge({ id: "c1" }), charge({ id: "c2" })];
    const txs = [
      tx({ id: "t1", amountCents: -8_500 }),
      tx({ id: "t2", amountCents: -8_450 }),
    ];
    expect(matchScheduled(charges, txs)).toEqual([
      { chargeId: "c1", transactionId: "t2" },
      { chargeId: "c2", transactionId: "t1" },
    ]);
  });
  it("breaks a tie by the nearer date, then by id", () => {
    const near = tx({ id: "t2", date: "2026-03-11" });
    const far = tx({ id: "t1", date: "2026-03-14" });
    expect(matchScheduled([charge()], [far, near])).toEqual([
      { chargeId: "c1", transactionId: "t2" },
    ]);
    const a = tx({ id: "ta", date: "2026-03-09" });
    const b = tx({ id: "tb", date: "2026-03-11" });
    expect(matchScheduled([charge()], [b, a])[0]!.transactionId).toBe("ta");
  });
  it("gives the same answer in any order", () => {
    const charges = [
      charge({ id: "c1" }),
      charge({ id: "c2", dueDate: "2026-03-12" }),
    ];
    const txs = [
      tx({ id: "t1", date: "2026-03-10" }),
      tx({ id: "t2", date: "2026-03-12" }),
    ];
    expect(matchScheduled([...charges].reverse(), [...txs].reverse())).toEqual(
      matchScheduled(charges, txs),
    );
  });
});

describe("possibleMatches", () => {
  it("offers the same amount under another name, and the name at another amount", () => {
    const found = possibleMatches(charge(), [
      tx({ id: "name", amountCents: -9_900 }),
      tx({ id: "amount", merchant: "Unknown Utility" }),
      tx({ id: "both", date: "2026-03-20" }),
      tx({ id: "neither", merchant: "Metro Power", amountCents: -100 }),
    ]);
    expect(found).toEqual([
      { transactionId: "both", why: "both" },
      { transactionId: "amount", why: "same-amount" },
      { transactionId: "name", why: "same-merchant" },
    ]);
  });
  it("looks seven days back and forty-five ahead", () => {
    const at = (date: string) =>
      possibleMatches(charge(), [tx({ date })]).length;
    expect(at("2026-03-03")).toBe(1);
    expect(at("2026-03-02")).toBe(0);
    expect(at("2026-04-24")).toBe(1);
    expect(at("2026-04-25")).toBe(0);
  });
  it("ranks by how near the amount is, then the date, then the id", () => {
    const ids = (list: ScheduledCandidate[]) =>
      possibleMatches(charge(), list).map((p) => p.transactionId);
    expect(
      ids([
        tx({ id: "far", amountCents: -8_300, date: "2026-03-10" }),
        tx({ id: "near", amountCents: -8_500, date: "2026-03-20" }),
      ]),
    ).toEqual(["near", "far"]);
    expect(
      ids([
        tx({ id: "late", amountCents: -8_400, date: "2026-03-17" }),
        tx({ id: "soon", amountCents: -8_500, date: "2026-03-11" }),
      ]),
    ).toEqual(["soon", "late"]);
    expect(
      ids([
        tx({ id: "tb", date: "2026-03-11" }),
        tx({ id: "ta", date: "2026-03-09" }),
      ]),
    ).toEqual(["ta", "tb"]);
    expect(ids([tx({ id: "tb" }), tx({ id: "ta" })])).toEqual(["ta", "tb"]);
  });
  it("shows five by default", () => {
    const many = Array.from({ length: 9 }, (_, i) => tx({ id: `t${i}` }));
    expect(possibleMatches(charge(), many)).toHaveLength(5);
  });
  it("never offers money in or nothing at all", () => {
    const tiny = charge({ amountCents: -50 });
    expect(possibleMatches(tiny, [tx({ amountCents: 0 })])).toEqual([]);
    expect(possibleMatches(tiny, [tx({ amountCents: 50 })])).toEqual([]);
  });
  it("skips credits and other accounts, and stops at the limit", () => {
    expect(possibleMatches(charge(), [tx({ amountCents: 8_450 })])).toEqual([]);
    expect(possibleMatches(charge({ accountId: "a2" }), [tx()])).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) => tx({ id: `t${i}` }));
    expect(possibleMatches(charge(), many, 2)).toHaveLength(2);
  });
});

describe("coveredOccurrences", () => {
  const occ = (id: string, dueDate: string, recurringId = "r1") => ({
    id,
    recurringId,
    dueDate,
  });
  const standIn = (id: string, dueDate: string, reach = 15) => ({
    id,
    dueDate,
    recurringId: "r1",
    reach,
  });
  it("covers the occurrence nearest the charge", () => {
    const covered = coveredOccurrences(
      [standIn("c1", "2026-03-12")],
      [
        occ("o1", "2026-02-10"),
        occ("o2", "2026-03-10"),
        occ("o3", "2026-04-10"),
      ],
    );
    expect([...covered]).toEqual(["o2"]);
  });
  it("covers nothing beyond its reach or for another bill", () => {
    expect(
      coveredOccurrences(
        [standIn("c1", "2026-03-30", 10)],
        [occ("o1", "2026-03-10")],
      ).size,
    ).toBe(0);
    expect(
      coveredOccurrences(
        [standIn("c1", "2026-03-10")],
        [occ("o1", "2026-03-10", "r2")],
      ).size,
    ).toBe(0);
    expect(
      coveredOccurrences(
        [standIn("c1", "2026-03-15", 5)],
        [occ("o1", "2026-03-10")],
      ).size,
    ).toBe(1);
  });
  it("lets each occurrence go to one charge, the earlier first", () => {
    const covered = coveredOccurrences(
      [standIn("c2", "2026-03-11"), standIn("c1", "2026-03-10")],
      [occ("o1", "2026-03-10")],
    );
    expect([...covered]).toEqual(["o1"]);
    const two = coveredOccurrences(
      [standIn("c1", "2026-03-10"), standIn("c2", "2026-03-11")],
      [occ("o1", "2026-03-10"), occ("o2", "2026-03-20")],
    );
    expect([...two].sort()).toEqual(["o1", "o2"]);
  });
  it("breaks a tie between two equally near occurrences by id", () => {
    const at = (list: ReturnType<typeof occ>[]) => [
      ...coveredOccurrences([standIn("c1", "2026-03-15")], list),
    ];
    expect(at([occ("ob", "2026-03-20"), occ("oa", "2026-03-10")])).toEqual([
      "oa",
    ]);
    expect(at([occ("oa", "2026-03-10"), occ("ob", "2026-03-20")])).toEqual([
      "oa",
    ]);
  });
  it("prefers the nearer occurrence over a smaller id", () => {
    const covered = coveredOccurrences(
      [standIn("c1", "2026-03-15")],
      [occ("ob", "2026-03-17"), occ("oa", "2026-03-23")],
    );
    expect([...covered]).toEqual(["ob"]);
  });
  it("goes by date first and id second when charges compete", () => {
    const occurrences = [occ("o1", "2026-03-10"), occ("o2", "2026-03-20")];
    // The earlier date chooses first, whatever the ids.
    const byDate = coveredOccurrences(
      [standIn("a", "2026-03-14", 7), standIn("b", "2026-03-10", 5)],
      occurrences,
    );
    expect([...byDate].sort()).toEqual(["o1", "o2"]);
    // On one date, the smaller id chooses first.
    const byId = coveredOccurrences(
      [standIn("b", "2026-03-14", 15), standIn("a", "2026-03-14", 5)],
      [occ("o1", "2026-03-10"), occ("o2", "2026-03-20")],
    );
    expect([...byId].sort()).toEqual(["o1", "o2"]);
  });
});
