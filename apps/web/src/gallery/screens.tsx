import Connections from "@/screens/connections/sample";
import Views from "@/screens/views/sample";
import Dashboards from "@/screens/dashboards/sample";
import CashFlow from "@/screens/cash-flow/sample";
import Recurring from "@/screens/recurring/sample";
import Accounts from "@/screens/accounts/sample";
import Budgets from "@/screens/budgets/sample";
import Detail from "@/screens/transaction-drawer/sample";
import { useParams } from "@tanstack/react-router";
import { useState } from "react";
import Transactions from "@/screens/transactions/sample";
const samples = {
  connections: Connections,
  "cash-flow": CashFlow,
  views: Views,
  dashboards: Dashboards,
  recurring: Recurring,
  accounts: Accounts,
  budgets: Budgets,
  "transaction-drawer": Detail,
  transactions: Transactions,
};
export type Example = "normal" | "loading" | "empty" | "awkward" | "failed";
export default function Screens() {
  const { name } = useParams({ from: "/gallery/screens/$name" });
  const [example, set] = useState<Example>("normal");
  const Sample = Object.hasOwn(samples, name)
    ? samples[name as keyof typeof samples]
    : null;
  return (
    <div className="[--bar:0px]">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-small text-ink-2">
        <select
          aria-label="Sample screen"
          className="min-h-11 bg-bg md:min-h-8"
          value={name}
          onChange={(e) =>
            location.assign("/gallery/screens/" + e.target.value)
          }
        >
          {Object.keys(samples).map((s) => (
            <option key={s} value={s}>
              Sample · {s}
            </option>
          ))}
        </select>
        <select
          className="min-h-11 bg-bg md:min-h-8"
          aria-label="Sample state"
          value={example}
          onChange={(e) => set(e.target.value as Example)}
        >
          {["normal", "loading", "empty", "awkward", "failed"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      {Sample ? (
        <Sample key={example} example={example} retry={() => set("normal")} />
      ) : (
        <h1>Choose a sample</h1>
      )}
    </div>
  );
}
