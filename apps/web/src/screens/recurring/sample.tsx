import { useState } from "react";
import { categories, upcoming } from "@/sample/data";
import { notify } from "@/components/ui/toast";
import { state, type Demo } from "../demo";
import { Recurring, type Bill } from "./view";
export default function Sample(d: Demo) {
  const [visible, set] = useState(true);
  const history = (cents: number, day = "08") =>
    ["2026-02-08", "2026-01-08", "2025-12-08"].map((date) => ({
      date: date.slice(0, 8) + day,
      cents,
    }));
  const bill = (
    name: string,
    cents: number,
    day: string,
    status: Bill["state"],
  ): Bill => ({
    id: name,
    name,
    cents,
    category: categories.subscriptions,
    share: 0,
    interval: "Monthly",
    state: status,
    date: "2026-03-" + day,
    charges: history(cents, day),
  });
  const bills: Bill[] = [
    {
      ...bill("Harbor Property Co", 150000, "01", "Paid"),
      category: categories.rent,
    },
    bill("Reelbox", 1200, "02", "Paid"),
    bill("Community gym", 3400, "08", "Overdue"),
    ...upcoming.map((b) => ({
      ...bill(b.name, b.cents, b.date.slice(-2), "Upcoming"),
      ...b,
      ...(b.id === "music" ? { old: 1499, charges: history(1499, "17") } : {}),
    })),
    bill(
      d.example === "awkward"
        ? "Neighborhood cultural society and independent publications membership"
        : "Sunday Review",
      d.example === "awkward" ? 2300000 : 900,
      "24",
      "Upcoming",
    ),
    bill("Cloud archive", 499, "28", "Probably ended"),
  ];
  return (
    <Recurring
      {...state(d)}
      bills={bills}
      month="March"
      remaining={bills.reduce(
        (s, b) => s + (b.state === "Upcoming" ? b.cents : 0),
        0,
      )}
      yearly={bills.reduce(
        (s, b) => s + (b.state === "Probably ended" ? 0 : b.cents * 12),
        0,
      )}
      suggestions={
        visible
          ? [
              {
                ...bill("Morning Post", 799, "08", "Upcoming"),
                reason: "Three matching monthly charges.",
              },
            ]
          : []
      }
      categories={Object.values(categories)}
      onDecide={(_, yes) => {
        set(false);
        notify(yes ? "Confirmed" : "Dismissed", () => set(true));
      }}
      onAction={(_, a) => notify(a)}
      onSave={() => notify("Bill saved")}
      onPick={() => notify("Choose a transaction")}
    />
  );
}
