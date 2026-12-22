import type { Activity } from "@budget-buddy/api-client";
import type { Left } from "@/components/activity";

const line = (
  subject: string,
  what: string,
  before: string | null,
  after: string | null,
) => ({ transactionId: null, subject, what, before, after });
const claude = { id: "one", name: "Claude on my laptop" };

export const sampleActivity: Activity[] = [
  {
    id: "a4",
    at: "2026-03-09T18:20:00Z",
    actor: "user",
    agent: null,
    title: "Categorised a transaction",
    count: 1,
    lines: [
      line("Corner Cafe, Mar 8, $4.50", "Category", "Shopping", "Coffee"),
    ],
    undo: false,
    undone: false,
  },
  {
    id: "a3",
    at: "2026-03-09T18:12:00Z",
    actor: "agent",
    agent: claude,
    title: "Added a rule and categorised 38 transactions",
    count: 39,
    lines: [
      line("Marigold & Sons is Home", "Added", null, null),
      line(
        "Marigold & Sons Specialty Hardware, Garden Supply and Seasonal Emporium, Mar 6, $1,284.40",
        "Category",
        "Shopping",
        "Home upkeep",
      ),
      line("Marigold & Sons, Feb 2, $18.20", "Category", "None", "Home upkeep"),
    ],
    undo: false,
    undone: false,
  },
  {
    id: "a2",
    at: "2026-03-07T08:40:00Z",
    actor: "user",
    agent: null,
    title: "Undid: tagged 2 transactions",
    count: 2,
    lines: [
      line("Lakeside Cabins, Mar 1, $420.00", "Tag", "Trip", null),
      line("Harbor Fuel, Mar 1, $38.10", "Tag", "Trip", null),
    ],
    undo: true,
    undone: false,
  },
  {
    id: "a1",
    at: "2026-03-07T08:38:00Z",
    actor: "agent",
    agent: claude,
    title: "Tagged 3 transactions",
    count: 3,
    lines: [
      line("Lakeside Cabins, Mar 1, $420.00", "Tag", null, "Trip"),
      line("Harbor Fuel, Mar 1, $38.10", "Tag", null, "Trip"),
      line("Harbor Fuel, Mar 2, $41.00", "Tag", null, "Trip"),
    ],
    undo: false,
    undone: true,
  },
];
export const sampleLeft: Record<string, Left[]> = {
  a1: [
    {
      subject: "Harbor Fuel, Mar 2, $41.00",
      what: "Tag",
      why: "it was changed again since",
    },
  ],
};
