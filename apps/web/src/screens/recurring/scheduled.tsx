// Charges somebody knows are coming, such as a utility bill from an email: what
// is expected, what the bank has shown, and what never came.
import { CategoryMark } from "@/components/category";
import { MoneyAmount } from "@/components/money-amount";
import { Tag } from "@/components/tag";
import { Button } from "@/components/ui/button";
import { Panel, Section } from "@/components/ui/panel";
import { dueIn, shortDate } from "@/lib/date";
import type { Category } from "@/types";

export interface Scheduled {
  id: string;
  merchant: string;
  /** What was expected, positive. */
  cents: number;
  date: string;
  state: "expected" | "missed" | "matched";
  category: Category | null;
  note: string | null;
  /** The bill it stands in for. */
  billName: string | null;
  daysLate: number | null;
  /** What the bank showed, once it did. */
  paid: { cents: number; date: string } | null;
  /** Transactions that might be it, best first. */
  possible: {
    transactionId: string;
    merchant: string;
    cents: number;
    date: string;
    sameAmount: boolean;
  }[];
}

export function ScheduledSection({
  items,
  today,
  onSchedule,
  onTakeBack,
  onMatch,
}: {
  items: Scheduled[];
  today: string;
  onSchedule: () => void;
  onTakeBack: (id: string) => void;
  onMatch: (id: string, transactionId: string) => void;
}) {
  const missed = items.filter((c) => c.state === "missed").length;
  return (
    <Section
      title="Scheduled"
      aside={
        missed
          ? `${missed} never showed up`
          : items.length
            ? "Charges you know are coming"
            : undefined
      }
      action={
        <Button size="sm" onClick={onSchedule}>
          Schedule a charge
        </Button>
      }
    >
      {items.length ? (
        <Panel data-slot="scheduled">
          <ul className="divide-y divide-line px-4 md:px-5">
            {items.map((c) => (
              <ScheduledRow
                key={c.id}
                charge={c}
                today={today}
                onTakeBack={onTakeBack}
                onMatch={onMatch}
              />
            ))}
          </ul>
        </Panel>
      ) : (
        <p className="text-aside text-ink-3">
          When an email says a bill is coming, schedule it so it counts now and
          you’re told if it never arrives.
        </p>
      )}
    </Section>
  );
}

function ScheduledRow({
  charge: c,
  today,
  onTakeBack,
  onMatch,
}: {
  charge: Scheduled;
  today: string;
  onTakeBack: (id: string) => void;
  onMatch: (id: string, transactionId: string) => void;
}) {
  return (
    <li data-scheduled={c.id} data-state={c.state} className="grid gap-2 py-4">
      <div className="flex items-center gap-3">
        <CategoryMark category={c.category} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 font-medium break-words">
            {c.merchant}
          </span>
          <span className="flex flex-wrap items-center gap-x-2 text-small text-ink-2">
            {c.state === "matched" ? (
              <Tag tone="good">Paid</Tag>
            ) : c.state === "missed" ? (
              <Tag tone="over">Never showed up</Tag>
            ) : (
              <span>
                {c.date < today ? "Was due" : "Due"} {dueIn(c.date, today)}
              </span>
            )}
            <span className="tabular">
              {c.state === "matched" && c.paid
                ? shortDate(c.paid.date)
                : shortDate(c.date)}
            </span>
            {c.billName && <span>Stands in for {c.billName}</span>}
          </span>
        </span>
        <MoneyAmount
          cents={-(c.paid?.cents ?? c.cents)}
          kind="flow"
          size="row"
        />
      </div>
      {c.note && <p className="text-small text-ink-3">{c.note}</p>}
      {c.state === "missed" && (
        <p className="text-small text-ink-2">
          Nothing from the bank {c.daysLate} days after its date.
          {c.possible.length ? " Is it one of these?" : ""}
        </p>
      )}
      {c.state !== "matched" && c.possible.length > 0 && (
        <ul className="grid gap-1" aria-label={`Maybe ${c.merchant}`}>
          {c.possible.slice(0, 3).map((p) => (
            <li key={p.transactionId} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-small">
                {shortDate(p.date)} · {p.merchant}{" "}
                <MoneyAmount cents={-p.cents} kind="flow" />
                {p.sameAmount ? "" : " (another amount)"}
              </span>
              <Button
                size="sm"
                aria-label={`It’s this: ${c.merchant} was ${p.merchant} on ${shortDate(p.date)}`}
                onClick={() => onMatch(c.id, p.transactionId)}
              >
                It’s this
              </Button>
            </li>
          ))}
        </ul>
      )}
      {c.state !== "matched" && (
        <div>
          <Button
            variant="quiet"
            size="sm"
            aria-label={`Take it back: ${c.merchant}`}
            onClick={() => onTakeBack(c.id)}
          >
            Take it back
          </Button>
        </div>
      )}
    </li>
  );
}
