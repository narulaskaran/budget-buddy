import { useState } from "react";
import { categories, upcoming } from "@/sample/data";
import { notify } from "@/components/ui/toast";
import type { Category } from "@/types";
import { state, type Demo } from "../demo";
import { Recurring, type Row, type Show } from "./view";

export default function Sample(d: Demo) {
  const [visible, set] = useState(true);
  const [show, setShow] = useState<Show>("all");
  const row = (
    name: string,
    cents: number,
    day: string,
    status: Row["state"],
    category: Category = categories.subscriptions,
  ): Row => ({
    key: name,
    billId: name,
    name,
    cents: -cents,
    category,
    state: status,
    date: "2026-03-" + day,
  });
  const long =
    d.example === "awkward"
      ? "Neighborhood cultural society and independent publications membership"
      : "Sunday Review";
  const rows: Row[] = [
    row("Harbor Property Co", 150000, "01", "paid", categories.rent),
    row("Reelbox", 1200, "02", "paid"),
    row("Community gym", 3400, "08", "overdue"),
    ...upcoming.map((b) => ({
      ...row(b.name, b.cents, b.date.slice(-2), "due" as const, b.category),
      ...(b.id === "music" ? { was: -1499 } : {}),
    })),
    row(long, d.example === "awkward" ? 2300000 : 900, "24", "due"),
  ];
  const total = rows.reduce(
    (sum, r) => sum + (r.state === "paid" ? 0 : r.cents),
    0,
  );
  return (
    <Recurring
      {...state(d)}
      month="2026-03"
      today="2026-03-10"
      rows={rows}
      stillToCome={total}
      yearly={rows.reduce((sum, r) => sum + r.cents * 12, 0)}
      quiet={[]}
      ended={[
        {
          id: "cloud",
          name: "Cloud archive",
          category: categories.subscriptions,
          cents: -499,
          detail: "Monthly · probably ended",
        },
      ]}
      suggestions={
        visible
          ? [
              {
                id: "post",
                name: "Morning Post",
                category: categories.subscriptions,
                cents: -799,
                reason:
                  "Charged twice, about a month apart. Only two so far, so we’re asking.",
                charges: [
                  { date: "2026-02-08", cents: -799 },
                  { date: "2026-03-08", cents: -799 },
                ],
              },
            ]
          : []
      }
      show={show}
      onShow={setShow}
      scheduled={[
        {
          id: "water",
          merchant: "Harbor Water",
          cents: 6240,
          date: "2026-03-04",
          state: "missed",
          category: categories.subscriptions,
          note: "From the March email",
          billName: null,
          daysLate: 6,
          paid: null,
          possible: [
            {
              transactionId: "water-1",
              merchant: "Harbor Water Dept",
              cents: 6310,
              date: "2026-03-07",
              sameAmount: false,
            },
          ],
        },
        {
          id: "power",
          merchant: "Metro Power",
          cents: 13452,
          date: "2026-03-14",
          state: "expected",
          category: categories.subscriptions,
          note: null,
          billName: "Metro Power",
          daysLate: null,
          paid: null,
          possible: [],
        },
        {
          id: "gas",
          merchant: "Lakeside Gas",
          cents: 4800,
          date: "2026-03-02",
          state: "matched",
          category: categories.subscriptions,
          note: null,
          billName: null,
          daysLate: null,
          paid: { cents: 4800, date: "2026-03-02" },
          possible: [],
        },
      ]}
      onSchedule={() => notify("The form to schedule a charge opens here")}
      onTakeBack={() => notify("Taken back")}
      onMatch={() => notify("Matched")}
      onOpen={() => notify("The bill’s page opens here")}
      onAdd={() => notify("The add form opens here")}
      onDecide={(_, yes) => {
        set(false);
        notify(yes ? "Confirmed" : "Dismissed", () => set(true));
      }}
      onUndo={() => set(true)}
    />
  );
}
