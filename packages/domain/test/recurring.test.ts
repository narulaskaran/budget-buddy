import assert from "node:assert/strict";
import { test } from "vitest";
import {
  addDays,
  addMonths,
  detectRecurring,
  dueDatesFor,
  dueOn,
  matchBills,
  matchCredits,
  nextDueDate,
  occurrenceStatus,
  weekday,
  yearlyCostCents,
  type MatchBill,
  type RecurringTx,
} from "../src/index.ts";
import { postedHistory } from "../../connectors/src/mock/ledger.ts";
import { HISTORY_DAYS } from "../../connectors/src/link.ts";
import { addDays as mockAddDays } from "../../connectors/src/calendar.ts";

const tx = (
  id: string,
  date: string,
  amountCents: number,
  merchant: string,
  extra: Partial<RecurringTx> = {},
): RecurringTx => ({
  id,
  accountId: extra.accountId ?? "checking",
  date,
  amountCents,
  merchant,
  ...extra,
});

const series = (
  merchant: string,
  amountCents: number,
  dates: string[],
  extra: Partial<RecurringTx> = {},
): RecurringTx[] =>
  dates.map((date, i) =>
    tx(`${merchant}-${amountCents}-${i}`, date, amountCents, merchant, extra),
  );

const months = (start: string, count: number, day: number): string[] => {
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(dueOn(addMonths(start, i), day));
  return out;
};

const matchOne = (
  occurrences: MatchBill["occurrences"],
  rows: RecurringTx[],
  bill: Omit<MatchBill, "id" | "occurrences" | "varying"> & {
    varying?: boolean;
  },
) => matchBills([{ id: "bill", varying: false, ...bill, occurrences }], rows);

const offWeekend = (date: string): string => {
  const day = weekday(date);
  if (day === 6) return addDays(date, -1);
  if (day === 0) return addDays(date, -2);
  return date;
};

test("month-end due dates land on the last day of short months", () => {
  assert.equal(dueOn("2026-01", 31), "2026-01-31");
  assert.equal(dueOn("2026-02", 31), "2026-02-28");
  assert.equal(dueOn("2024-02", 31), "2024-02-29");
  assert.equal(
    nextDueDate({
      interval: "monthly",
      after: "2026-01-31",
      anchorDay: 31,
      anchorDay2: null,
    }),
    "2026-02-28",
  );
});

test("the 31st starting in February still uses the last day of shorter months", () => {
  const dates = dueDatesFor(
    {
      interval: "monthly",
      anchorDay: 31,
      anchorDay2: null,
      anchorDate: null,
      varying: false,
      amountCents: -10_00,
      start: "2026-02-01",
    },
    "2026-04-15",
  );
  assert.deepEqual(dates.slice(0, 3), [
    "2026-02-28",
    "2026-03-31",
    "2026-04-30",
  ]);
});

test("detects weekly, biweekly, twice a month, monthly, quarterly and yearly", () => {
  const rows = [
    ...series(
      "Weekly Cleaner",
      -40_00,
      ["2026-01-05", "2026-01-12", "2026-01-19", "2026-01-26"],
      { plaidPrimary: "GENERAL_SERVICES" },
    ),
    ...series(
      "Biweekly Pay",
      1_200_00,
      ["2026-01-02", "2026-01-16", "2026-01-30", "2026-02-13"],
      { plaidPrimary: "INCOME", plaidDetailed: "INCOME_WAGES" },
    ),
    ...series(
      "Twice Pay",
      2_000_00,
      [
        "2026-01-15",
        "2026-01-30",
        "2026-02-13",
        "2026-02-27",
        "2026-03-13",
        "2026-03-31",
      ],
      { plaidPrimary: "INCOME" },
    ),
    ...series("Monthly Rent", -1_500_00, months("2026-01", 3, 1), {
      plaidPrimary: "RENT_AND_UTILITIES",
      plaidDetailed: "RENT_AND_UTILITIES_RENT",
    }),
    ...series("Quarterly Tax", -300_00, [
      "2025-01-15",
      "2025-04-15",
      "2025-07-15",
    ]),
    ...series("Yearly Domain", -12_00, [
      "2024-03-01",
      "2025-03-01",
      "2026-03-01",
    ]),
  ];
  const found = detectRecurring(rows);
  const byName = Object.fromEntries(found.map((c) => [c.merchant, c]));
  assert.equal(byName["Weekly Cleaner"]?.interval, "weekly");
  assert.equal(byName["Biweekly Pay"]?.interval, "biweekly");
  assert.equal(byName["Twice Pay"]?.interval, "semimonthly");
  assert.equal(byName["Monthly Rent"]?.interval, "monthly");
  assert.equal(byName["Quarterly Tax"]?.interval, "quarterly");
  assert.equal(byName["Yearly Domain"]?.interval, "yearly");
});

test("weekly groceries at about $80 are not a bill", () => {
  const rows = [
    "2026-01-03",
    "2026-01-10",
    "2026-01-17",
    "2026-01-24",
    "2026-01-31",
  ].map((date, i) =>
    tx(`g${i}`, date, -80_00 - i * 50, "Neighborhood Grocer", {
      plaidPrimary: "FOOD_AND_DRINK",
      plaidDetailed: "FOOD_AND_DRINK_GROCERIES",
    }),
  );
  assert.deepEqual(detectRecurring(rows), []);
});

test("a bill every second month is not a monthly one, one missed month is", () => {
  const every = (dates: string[]) =>
    detectRecurring(series("Harbor Water", -61_00, dates)).filter(
      (c) => c.interval === "monthly",
    );
  const all = months("2025-05", 11, 10);
  assert.equal(every(all.filter((_, i) => i % 2 === 0)).length, 0);
  assert.equal(every(all.filter((_, i) => i !== 4)).length, 1);
});

test("weekly $5.25 coffee may be a suggestion but never clear", () => {
  const rows = series(
    "Corner Coffee",
    -525,
    ["2026-01-05", "2026-01-12", "2026-01-19", "2026-01-26"],
    {
      plaidPrimary: "FOOD_AND_DRINK",
      plaidDetailed: "FOOD_AND_DRINK_COFFEE",
    },
  );
  const found = detectRecurring(rows);
  assert.ok(found.every((c) => c.confidence !== "clear"));
});

test("$18, $145 and $32 at one restaurant are not a bill", () => {
  const rows = [
    tx("r1", "2026-01-03", -18_00, "Noodle House", {
      plaidPrimary: "FOOD_AND_DRINK",
      plaidDetailed: "FOOD_AND_DRINK_RESTAURANT",
    }),
    tx("r2", "2026-02-07", -145_00, "Noodle House", {
      plaidPrimary: "FOOD_AND_DRINK",
      plaidDetailed: "FOOD_AND_DRINK_RESTAURANT",
    }),
    tx("r3", "2026-03-01", -32_00, "Noodle House", {
      plaidPrimary: "FOOD_AND_DRINK",
      plaidDetailed: "FOOD_AND_DRINK_RESTAURANT",
    }),
  ];
  assert.equal(
    detectRecurring(rows).filter((c) => c.confidence === "clear").length,
    0,
  );
});

test("$9.99 on the 4th and $10.99 or $14.99 on the 18th are two monthly bills", () => {
  for (const second of [-10_99, -14_99]) {
    const rows = [
      ...["2026-01-04", "2026-02-04", "2026-03-04"].map((date, i) =>
        tx(`a${second}-${i}`, date, -9_99, "App Store", {
          plaidPrimary: "ENTERTAINMENT",
          plaidDetailed: "ENTERTAINMENT_TV_AND_MOVIES",
        }),
      ),
      ...["2026-01-18", "2026-02-18", "2026-03-18"].map((date, i) =>
        tx(`b${second}-${i}`, date, second, "App Store", {
          plaidPrimary: "ENTERTAINMENT",
          plaidDetailed: "ENTERTAINMENT_MUSIC_AND_AUDIO",
        }),
      ),
    ];
    const found = detectRecurring(rows).filter((c) => c.confidence === "clear");
    assert.equal(found.length, 2, String(second));
    assert.deepEqual(
      found.map((c) => c.amountCents).sort((a, b) => a - b),
      [second, -9_99].sort((a, b) => a - b),
    );
    assert.ok(found.every((c) => c.interval === "monthly"));
  }
});

test("the 1st and 15th and the 15th and last day survive weekend shifts", () => {
  for (const pair of [
    [1, 15],
    [15, 31],
  ] as const) {
    const dates: string[] = [];
    for (let i = 0; i < 12; i++) {
      const month = addMonths("2026-01", i);
      dates.push(offWeekend(dueOn(month, pair[0])));
      dates.push(offWeekend(dueOn(month, pair[1])));
    }
    const rows = dates.map((date, i) =>
      tx(`p${pair[0]}-${i}`, date, 2_000_00, "Employer Payroll", {
        plaidPrimary: "INCOME",
        plaidDetailed: "INCOME_WAGES",
      }),
    );
    const found = detectRecurring(rows);
    assert.equal(found[0]?.interval, "semimonthly", pair.join("-"));
    assert.equal(found[0]?.confidence, "clear");
  }
});

test("seasonal utility bills from $65 to $235 match every month", () => {
  const amounts = [
    -65_00, -80_00, -120_00, -235_00, -200_00, -90_00, -70_00, -150_00,
  ];
  const rows = amounts.map((amount, i) =>
    tx(`u${i}`, dueOn(addMonths("2026-01", i), 5), amount, "Power Company", {
      plaidPrimary: "RENT_AND_UTILITIES",
      plaidDetailed: "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY",
    }),
  );
  const found = detectRecurring(rows);
  assert.equal(found[0]?.confidence, "clear");
  assert.equal(found[0]?.varying, true);
  const dues = months("2026-01", 8, 5).map((dueDate, i) => ({
    id: `o${i}`,
    dueDate,
    amountCents: found[0]!.amountCents,
  }));
  const matches = matchOne(dues, rows, {
    interval: "monthly",
    varying: true,
    merchant: "Power Company",
    amountCents: found[0]!.amountCents,
  });
  assert.equal(matches.length, 8);
});

test("$50, $50, $50, $75, $75 flags a price change and still matches", () => {
  const rows = [
    tx("a", "2026-01-01", -50_00, "Magazine", {
      plaidPrimary: "GENERAL_SERVICES",
    }),
    tx("b", "2026-02-01", -50_00, "Magazine"),
    tx("c", "2026-03-01", -50_00, "Magazine"),
    tx("d", "2026-04-01", -75_00, "Magazine"),
    tx("e", "2026-05-01", -75_00, "Magazine"),
  ];
  const found = detectRecurring(rows);
  assert.equal(found[0]?.priceChange?.oldAmountCents, -50_00);
  assert.equal(found[0]?.priceChange?.newAmountCents, -75_00);
  const matches = matchOne(
    [
      { id: "o1", dueDate: "2026-04-01", amountCents: -50_00 },
      { id: "o2", dueDate: "2026-05-01", amountCents: -50_00 },
    ],
    rows,
    { interval: "monthly", merchant: "Magazine", amountCents: -50_00 },
  );
  assert.equal(matches.length, 2);
});

test("two equal bills and one charge give the charge to the earlier bill", () => {
  const matches = matchBills(
    [
      {
        id: "bill-a",
        merchant: "App Store",
        interval: "monthly",
        amountCents: -999,
        varying: false,
        occurrences: [{ id: "oa", dueDate: "2026-03-04", amountCents: -999 }],
      },
      {
        id: "bill-b",
        merchant: "App Store",
        interval: "monthly",
        amountCents: -999,
        varying: false,
        occurrences: [{ id: "ob", dueDate: "2026-03-04", amountCents: -999 }],
      },
    ],
    [tx("charge", "2026-03-04", -999, "App Store")],
  );
  assert.equal(matches.length, 1);
  assert.equal(matches[0]?.billId, "bill-a");
});

test("expected credits take income or transfers in, not refunds", () => {
  const occ = [{ id: "c1", dueDate: "2026-03-02", amountCents: 100_000 }];
  const refund = matchCredits(occ, [
    tx("ref", "2026-03-02", 100_000, "Shop", {
      plaidPrimary: "GENERAL_MERCHANDISE",
      refundOf: "buy",
    }),
  ]);
  const transfer = matchCredits(occ, [
    tx("in", "2026-03-02", 100_000, "Roommate", {
      plaidPrimary: "TRANSFER_IN",
    }),
  ]);
  assert.equal(refund.length, 0);
  assert.equal(transfer.length, 1);
});

test("transfers and card payments are never suggested", () => {
  const rows = [
    ...series(
      "Card payment to everyday card",
      -800_00,
      months("2026-01", 3, 9),
      {
        plaidPrimary: "LOAN_PAYMENTS",
        plaidDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
      },
    ),
    ...series("Transfer to savings", -200_00, months("2026-01", 3, 4), {
      plaidPrimary: "TRANSFER_OUT",
    }),
  ];
  assert.deepEqual(detectRecurring(rows), []);
});

test("occurrence status covers expected, matched, skipped and overdue", () => {
  assert.equal(
    occurrenceStatus({ dueDate: "2026-03-20", today: "2026-03-10" }),
    "expected",
  );
  assert.equal(
    occurrenceStatus({
      dueDate: "2026-03-01",
      today: "2026-03-10",
      matchedTransactionId: "t1",
    }),
    "matched",
  );
  assert.equal(
    occurrenceStatus({
      dueDate: "2026-03-01",
      today: "2026-03-10",
      skipped: true,
    }),
    "skipped",
  );
  assert.equal(
    occurrenceStatus({ dueDate: "2026-02-01", today: "2026-03-10" }),
    "overdue",
  );
});

test("yearly cost uses the interval", () => {
  assert.equal(yearlyCostCents("monthly", -1_500_00), -18_000_00);
  assert.equal(yearlyCostCents("weekly", -40_00), -2_080_00);
});

test("rejects duplicate ids, impossible dates and fractional cents", () => {
  assert.throws(() =>
    detectRecurring([
      tx("a", "2026-01-01", -100, "Shop"),
      tx("a", "2026-02-01", -100, "Shop"),
    ]),
  );
  assert.throws(() => detectRecurring([tx("a", "2026-02-30", -100, "Shop")]));
  assert.throws(() => detectRecurring([tx("a", "2026-01-01", -10.5, "Shop")]));
});

test("mock household: no habit counted, at least 9 of 10 real bills found", () => {
  const today = "2026-12-22";
  const start = mockAddDays(today, -HISTORY_DAYS);
  const history = postedHistory(7, start, today);
  const rows: RecurringTx[] = history.map((entry) => ({
    id: entry.id,
    accountId: entry.account,
    date: entry.date,
    amountCents: entry.cents,
    merchant: entry.merchant,
    pending: entry.pending,
    plaidPrimary: entry.category.split("/")[0],
    plaidDetailed: entry.category.replace("/", "_"),
    accountKind:
      entry.account === "loan"
        ? "loan"
        : entry.account === "everyday" || entry.account === "travel"
          ? "credit"
          : "checking",
  }));
  const found = detectRecurring(rows);
  const counted = found.filter((c) => c.confidence === "clear");
  for (const habit of [
    "Corner Coffee",
    "Neighborhood Grocer",
    "Noodle House",
    "Taco Counter",
    "Corner Pharmacy",
    "Warehouse Club",
    "Fuel Station",
  ])
    assert.equal(
      counted.some((c) => c.merchant === habit),
      false,
      habit,
    );
  const real = [
    "Apartment Rent",
    "Power Company",
    "Internet Provider",
    "Phone Carrier",
    "Renters Insurance",
    "City Transit Pass",
    "Student Loan Payment",
    "Film Streaming",
    "Music Streaming",
    "Community Gym",
    "Employer Payroll",
  ];
  const hit = real.filter((name) =>
    found.some((c) => c.merchant === name && c.transactionIds.length >= 3),
  );
  assert.ok(
    hit.length >= Math.ceil(real.length * 0.9),
    `found ${hit.length}/${real.length}: missing ${real.filter((n) => !hit.includes(n)).join(", ")}; counted ${counted.map((c) => `${c.merchant}:${c.interval}:${c.confidence}`).join(", ")}`,
  );
});

test("pay every 14 days is not taken for twice a month, nor the reverse", () => {
  for (let day = 1; day <= 14; day++)
    for (const count of [6, 8, 10, 26]) {
      const start = `2026-01-${String(day).padStart(2, "0")}`;
      const dates = Array.from({ length: count }, (_, i) =>
        addDays(start, i * 14),
      );
      const [found] = detectRecurring(series("Work Payroll", 200_000, dates));
      assert.equal(found?.interval, "biweekly", `${start} x${count}`);
    }
  for (const days of [
    [1, 15],
    [15, 31],
    [5, 20],
  ])
    for (const [month, count, back] of [
      ["2026-01", 3, true],
      ["2026-01", 6, true],
      ["2025-02", 4, false],
      ["2025-08", 6, false],
      ["2025-02", 12, true],
    ] as const) {
      const dates = Array.from({ length: count }, (_, i) =>
        days.map((d) => dueOn(addMonths(month, i), d)),
      )
        .flat()
        .map((due) => {
          const day = weekday(due);
          if (day === 6) return addDays(due, back ? -1 : 2);
          return day === 0 ? addDays(due, back ? -2 : 1) : due;
        });
      const [found] = detectRecurring(series("Work Payroll", 200_000, dates));
      assert.equal(
        found?.interval,
        "semimonthly",
        `${days} from ${month} x${count}`,
      );
    }
});

test("a holiday shift keeps fortnightly pay, and rent on the 1st stays monthly", () => {
  const interval = (merchant: string, amount: number, dates: string) =>
    detectRecurring(series(merchant, amount, dates.split(" ")))[0]?.interval;
  for (const dates of [
    "2025-06-20 2025-07-03 2025-07-18 2025-08-01",
    "2025-01-16 2025-01-31 2025-02-14 2025-02-28 2025-03-14",
  ])
    assert.equal(interval("Work Payroll", 200_000, dates), "biweekly");
  assert.equal(
    interval(
      "Home Rent",
      -150_000,
      "2025-10-01 2025-10-31 2025-12-01 2026-01-01 2026-01-30",
    ),
    "monthly",
  );
});
