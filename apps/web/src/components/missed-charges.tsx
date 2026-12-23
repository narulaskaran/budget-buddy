// What Overview says when a charge somebody scheduled never reached the bank.
import { Link } from "@tanstack/react-router";
import { AlertIcon } from "@/components/icons";
import { MoneyAmount } from "@/components/money-amount";
import { buttonClass } from "@/components/ui/button";
import { shortDate } from "@/lib/date";

export interface MissedCharge {
  id: string;
  merchant: string;
  /** What was expected, positive. */
  cents: number;
  dueDate: string;
  daysLate: number;
}

const SHOWN = 3;

export function MissedCharges({ charges }: { charges: MissedCharge[] }) {
  if (charges.length === 0) return null;
  const more = charges.length - SHOWN;
  return (
    <div
      role="status"
      data-alert="missed-charges"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-control bg-warn-wash px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
        <AlertIcon className="mt-0.5 text-warn" />
        <div className="min-w-0">
          <p className="font-semibold">
            {charges.length === 1
              ? "A charge you were expecting hasn’t shown up"
              : `${charges.length} charges you were expecting haven’t shown up`}
          </p>
          <ul className="text-small text-ink-2">
            {charges.slice(0, SHOWN).map((c) => (
              <li key={c.id}>
                {c.merchant}, <MoneyAmount cents={c.cents} display="auto" />,
                was due {shortDate(c.dueDate)}
                {c.daysLate > 1 ? ` (${c.daysLate} days ago)` : ""}.
              </li>
            ))}
            {more > 0 && <li>And {more} more.</li>}
          </ul>
        </div>
      </div>
      <Link to="/recurring" className={buttonClass({ size: "sm" })}>
        Look into it
      </Link>
    </div>
  );
}
