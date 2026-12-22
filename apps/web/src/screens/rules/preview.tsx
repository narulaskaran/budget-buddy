// What a rule would do to the transactions already here: before and after, and
// which it leaves alone because someone has decided by hand.
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { MoneyAmount } from "@/components/money-amount";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { fullDate } from "@/lib/date";
import { cn } from "@/lib/utils";
import {
  changesOf,
  whyHeld,
  type Names,
  type Preview,
  type Sample,
} from "./words.ts";

const FEW = 5;
const number = (n: number) => n.toLocaleString("en-US");
export const times = (n: number) =>
  `${number(n)} ${n === 1 ? "transaction" : "transactions"}`;

function Row({ sample, children }: { sample: Sample; children: ReactNode }) {
  return (
    <li
      data-sample={sample.id}
      className="border-b border-line py-2.5 last:border-0"
    >
      <span className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate font-medium">
          {sample.before.merchant}
        </span>
        <MoneyAmount
          kind="flow"
          cents={sample.amountCents}
          neutral={sample.before.type === "transfer"}
        />
      </span>
      <span className="block text-small text-ink-3">
        {fullDate(sample.date)}
      </span>
      <span className="block text-small text-ink-2">{children}</span>
    </li>
  );
}

export function PreviewList({
  preview,
  names,
  stale,
  undecided,
}: {
  preview: Preview;
  names: Names;
  /** A newer answer is on its way. */
  stale?: boolean;
  /** The rule doesn't say yet what to do with its matches. */
  undecided?: boolean;
}) {
  const [all, showAll] = useState(false);
  const own = preview.matchCount !== null;
  // A draft shows its own matches; what older rules still owe is one line.
  const rows = preview.sample.filter((s) => s.matched);
  const shown = all ? rows : rows.slice(0, FEW);
  const others = own ? preview.count - preview.matchChanged! : 0;
  const total = preview.matchCount ?? preview.count;
  const held = own ? preview.matchHeld! : 0;
  return (
    <div
      className={cn(
        "grid gap-4 transition-opacity duration-(--dur-fast)",
        stale && "opacity-60",
      )}
    >
      <div aria-live="polite">
        <p className="text-heading" data-matches="">
          {own
            ? total
              ? `Matches ${times(total)}`
              : "Matches nothing yet"
            : `${times(total)} would change`}
        </p>
        {own && total > 0 && (
          <p className="text-small text-ink-2" data-would-change="">
            {undecided
              ? "Now choose what to do with them."
              : preview.matchChanged === 0
                ? "None of them would change."
                : `${number(preview.matchChanged!)} would change.`}
            {!undecided &&
              others > 0 &&
              ` Your other rules would change ${number(others)} more.`}
          </p>
        )}
        {own && total === 0 && (
          <p className="text-small text-ink-2">
            It will wait for the first one that fits.
          </p>
        )}
      </div>
      {shown.length > 0 && (
        <ul aria-label="Matching transactions">
          {shown.map((sample) => {
            const changes = changesOf(sample, names);
            return (
              <Row key={sample.id} sample={sample}>
                {undecided
                  ? names.category(sample.before.categoryId ?? "")
                  : changes.length
                    ? changes.map(({ from, to }, i) => (
                        <span key={i} className="block break-words">
                          <span className="text-ink-3">{from}</span>
                          <span aria-hidden="true"> → </span>
                          <span className="sr-only"> becomes </span>
                          <span className="font-medium text-ink">{to}</span>
                        </span>
                      ))
                    : sample.held.length
                      ? `${whyHeld(sample.held)} It stays.`
                      : "Already like this"}
              </Row>
            );
          })}
        </ul>
      )}
      {rows.length > FEW && !all && (
        <Button
          size="sm"
          className="justify-self-start"
          onClick={() => showAll(true)}
        >
          Show {rows.length - FEW} more
        </Button>
      )}
      {all && total > rows.length && (
        <p className="text-small text-ink-3">
          And {number(total - rows.length)} more like these.
        </p>
      )}
      {held > 0 && (
        <section
          aria-label="Left alone"
          className="rounded-control bg-sunken p-4"
        >
          <h3 className="font-semibold">
            {held === 1 ? "One is" : `${number(held)} are`} left as you set{" "}
            {held === 1 ? "it" : "them"}
          </h3>
          <p className="mt-1 text-small text-ink-2">
            A rule never changes what you decided by hand. To hand one back,
            open it and clear your choice.
          </p>
          <ul className="mt-2 grid gap-1.5 text-small">
            {preview.heldSample.map((sample) => (
              <li key={sample.id} data-held={sample.id}>
                <Link
                  to="/transactions/$id"
                  params={{ id: sample.id }}
                  className="font-medium text-accent-ink underline underline-offset-4"
                >
                  {sample.before.merchant}, {fullDate(sample.date)}
                </Link>
                <span className="text-ink-2"> · {whyHeld(sample.held)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export const PreviewSkeleton = () => (
  <div role="status" aria-label="Looking for matches" className="grid gap-3">
    <Skeleton className="h-5 w-48" />
    <Skeleton className="h-3.5 w-32" />
    {[0, 1, 2].map((i) => (
      <Skeleton key={i} className="h-14" />
    ))}
  </div>
);
