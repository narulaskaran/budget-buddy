// What Overview says when a bank has stopped bringing in news.
import { Link } from "@tanstack/react-router";
import { AlertIcon } from "@/components/icons";
import { buttonClass } from "@/components/ui/button";
import { fullDate } from "@/lib/date";
import { localDate } from "@/lib/when";

export interface BankTrouble {
  id: string;
  name: string;
  /** "Sign in again", "Consent expired". */
  state: string;
  /** When it last brought anything in. */
  last: string | null;
}

export function ConnectionWarning({ banks }: { banks: BankTrouble[] }) {
  const [first] = banks;
  if (!first) return null;
  const one = banks.length === 1;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-control bg-warn-wash px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
        <AlertIcon className="mt-0.5 text-warn" />
        <div className="min-w-0">
          <p className="font-semibold">
            {one
              ? `${first.name}: ${first.state.toLowerCase()}`
              : `${banks.length} banks need a look`}
          </p>
          <p className="text-small text-ink-2">
            {one
              ? first.last
                ? `Its transactions are up to ${fullDate(localDate(new Date(first.last)))}.`
                : "Nothing has come in from it yet."
              : banks
                  .map((bank) => `${bank.name}: ${bank.state.toLowerCase()}`)
                  .join(". ") + "."}
          </p>
        </div>
      </div>
      <Link to="/connections" className={buttonClass({ size: "sm" })}>
        Fix it
      </Link>
    </div>
  );
}
