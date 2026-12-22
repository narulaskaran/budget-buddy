import { useState } from "react";
import { TODAY, transactions } from "@/sample/data";
import { notify } from "@/components/ui/toast";
import { state, type Demo } from "../demo";
import { Accounts, type Account } from "./view";
export default function Sample(d: Demo) {
  const [account, open] = useState<Account>();
  const [range, set] = useState("6 mo");
  const [combined, toggle] = useState(false);
  const awkward = d.example === "awkward";
  const a = (
    name: string,
    balance: number | null,
    more: Partial<Account> = {},
  ): Account => ({ id: name, name, balance, asOf: "As of Mar 10", ...more });
  const groups = [
    {
      name: "Cash",
      accounts: [
        a("Joint checking", 482050),
        a("Rainy day", 1200000),
        a("Pocket cash", 8400, { manual: "Cash", note: "· Manual" }),
      ],
    },
    {
      name: "Credit cards",
      accounts: [
        a("Everyday card", -125000, { usage: "25%", limit: 500000 }),
        a("Travel card", awkward ? null : -38000),
      ],
    },
    {
      name: "Investments",
      accounts: [a("Index portfolio", 2480000), a("Retirement", 3600000)],
    },
    ...(awkward
      ? [
          {
            name: "Outside USD · not included",
            accounts: [
              a("International savings and foreign currency account", 150000, {
                currency: "EUR",
              }),
            ],
          },
        ]
      : []),
  ];
  const assets = 7770450;
  const debts = awkward ? 125000 : 163000;
  const balance = account ? account.balance : assets - debts;
  const n = range === "6 mo" ? 6 : range === "3 mo" ? 3 : 12;
  const history =
    balance === null
      ? []
      : [
          -720000, -640000, -612000, -419000, -438000, -380000, -298000,
          -200000, -244000, -136000, -68000, 0,
        ]
          .slice(-n)
          .map((x) => balance + (account ? Math.round(x / 100) : x));
  const invested =
    account && groups[2]!.accounts.some((a) => a.id === account.id);
  const holdings = [
    {
      id: "1",
      name: "Total market",
      value: 1890000,
      cost: 1700000,
      gain: 190000,
    },
    { id: "2", name: "Short bonds", value: 590000, cost: null, gain: null },
    {
      id: "3",
      name: "Total market",
      value: 3600000,
      cost: 3300000,
      gain: 300000,
    },
  ];
  return (
    <Accounts
      groups={groups}
      {...state(d)}
      title={account?.name ?? "Accounts"}
      balance={balance}
      assets={assets}
      debts={debts}
      delta={balance === null ? null : balance - history[0]!}
      since={balance === null ? undefined : "2026-02-28"}
      estimated={history.map((_, i) => i < history.length - 2)}
      notice={awkward ? "Estimate · one balance is unavailable." : undefined}
      months={history.map((_, i) =>
        new Date(Date.UTC(2026, 3 - n + i)).toISOString().slice(0, 7),
      )}
      history={history}
      range={range}
      onRange={set}
      account={account}
      onAccount={open}
      onManage={() => notify("Account settings")}
      combined={combined}
      onCombine={toggle}
      holdings={
        account
          ? invested
            ? account.name === "Retirement"
              ? holdings.slice(2)
              : holdings.slice(0, 2)
            : []
          : combined
            ? [
                {
                  id: "all",
                  name: "Total market",
                  value: 5490000,
                  cost: 5000000,
                  gain: 490000,
                },
                holdings[1]!,
              ]
            : holdings
      }
      activity={
        invested
          ? {
              title: "Investment activity",
              rows: [
                {
                  id: "buy",
                  title: "Buy · Total market",
                  amount: -50000,
                  date: TODAY,
                },
              ],
            }
          : undefined
      }
      transactions={
        invested
          ? []
          : transactions.filter((t) => t.account === account?.name).toReversed()
      }
      today={TODAY}
    />
  );
}
