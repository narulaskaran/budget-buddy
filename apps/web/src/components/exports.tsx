// The exports part of Settings. The browser fetches each file itself, so one
// of any size arrives without passing through this page.
import { useState } from "react";
import { MoneyAmount } from "@/components/money-amount";
import { buttonClass } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { csvAddress, EVERYTHING, lastFilters } from "@/lib/exports";
import { useTotals } from "@/screens/transactions/data";

function Filtered({ query }: { query: Record<string, string> }) {
  const totals = useTotals(query);
  if (!totals.data) return null;
  const { count, netCents } = totals.data;
  return (
    <p data-slot="filtered" className="mt-3 text-small text-ink-2">
      Or only{" "}
      <a
        href={csvAddress(query)}
        download=""
        className="font-medium text-ink underline underline-offset-4"
      >
        what you last filtered to
      </a>
      : {count.toLocaleString("en-US")} {count === 1 ? "match" : "matches"}, net{" "}
      <MoneyAmount size="row" cents={netCents} />
    </p>
  );
}

export function ExportsSection() {
  const [filters] = useState(lastFilters);
  return (
    <Panel className="divide-y divide-line">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 p-4 md:p-6">
        <div className="min-w-0 flex-1 basis-64">
          <h3 className="text-heading">Transactions</h3>
          <p className="mt-1 max-w-[52ch] text-ink-2">
            For a spreadsheet: one row for each transaction, or for each part of
            one that is split or spread.
          </p>
          {Object.keys(filters).length > 0 && <Filtered query={filters} />}
        </div>
        <a
          href={csvAddress({})}
          download=""
          className={buttonClass({ size: "sm" })}
        >
          Download CSV
        </a>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 p-4 md:p-6">
        <div className="min-w-0 flex-1 basis-64">
          <h3 className="text-heading">Everything</h3>
          <p className="mt-1 max-w-[52ch] text-ink-2">
            Accounts, transactions, budgets, rules, views and the rest in one
            file, to keep or to take to another app. It holds no bank keys, but
            it is all your money: store it with care.
          </p>
        </div>
        <a
          href={EVERYTHING}
          download=""
          className={buttonClass({ size: "sm" })}
        >
          Download JSON
        </a>
      </div>
    </Panel>
  );
}
