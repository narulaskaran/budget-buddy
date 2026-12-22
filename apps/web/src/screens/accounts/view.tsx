import { useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import { AccountEditor, type AccountChange } from "./editor";
import { TrendChart } from "@/charts/trend-chart";
import { DataTable } from "@/components/data-table";
import { TransactionList } from "@/components/transaction-list";
import { MoneyAmount } from "@/components/money-amount";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/field";
import { Panel, Section } from "@/components/ui/panel";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { PageHeader } from "@/shell/page-header";
import type { Txn } from "@/types";
import { Content, type Status, row, list, meta } from "../shared";
export type Account = {
  manual?: string;
  hidden?: boolean;
  closed?: boolean;
  id: string;
  name: string;
  asOf: string;
  balance: number | null;
  note?: string;
  limit?: number;
  usage?: string;
  foreignBalance?: string;
};
export type Holding = {
  id: string;
  name: string;
  value: number | null;
  cost: number | null;
  gain: number | null;
};
export type AccountsProps = Status & {
  groups: { name: string; accounts: Account[] }[];
  title: string;
  balance: number | null;
  assets: number;
  debts: number;
  delta: number | null;
  notice?: string;
  months: string[];
  history: number[];
  range: string;
  onRange: (v: string) => void;
  account?: Account;
  onAccount: (a?: Account) => void;
  onManage: (change: AccountChange, a?: Account) => void;
  holdings: Holding[];
  combined: boolean;
  onCombine: (v: boolean) => void;
  activity: Txn[];
  today: string;
  onTransaction: (t: Txn) => void;
};
export function Accounts(p: AccountsProps) {
  const [editing, edit] = useState(false);
  const add = (
    <Button variant="primary" size="sm" onClick={() => edit(true)}>
      Add account
    </Button>
  );
  return (
    <>
      {p.account && (
        <Button className="mb-3" size="sm" onClick={() => p.onAccount()}>
          ← Accounts
        </Button>
      )}
      <PageHeader
        title={p.title}
        actions={
          p.account ? (
            <Button onClick={() => edit(true)}>Manage account</Button>
          ) : (
            add
          )
        }
      />
      <Content {...p} empty="Bring your balances together" action={add}>
        <div className="grid items-start gap-8 xl:grid-cols-[5fr_4fr]">
          <div className="grid min-w-0 gap-6">
            <div>
              <p className={meta}>
                {p.account ? "Balance · " + p.account.asOf : "Net worth"}
              </p>
              <MoneyAmount
                size="large"
                className={
                  Math.abs(p.balance ?? 0) < 10000000
                    ? "text-[clamp(3rem,7vw,5rem)]"
                    : undefined
                }
                cents={p.balance}
              />
              <p className={meta}>
                <MoneyAmount kind="delta" cents={p.delta} /> since the start of
                this period
              </p>
              {p.notice && <p className="mt-2 text-aside">{p.notice}</p>}
            </div>
            <Panel className="min-w-0 p-4">
              <Section
                title={p.account ? "Balance history" : "Net worth over time"}
                action={
                  <SegmentedControl
                    label="Range"
                    value={p.range}
                    options={["3 mo", "6 mo", "1 yr"].map((value) => ({
                      value,
                      label: value,
                    }))}
                    onChange={p.onRange}
                  />
                }
              >
                <TrendChart
                  months={p.months}
                  series={[
                    {
                      name: p.account ? "Balance" : "Net worth",
                      cents: p.history,
                    },
                  ]}
                  summary={p.title + " over time"}
                  height={208}
                />
              </Section>
              {!p.account && (
                <div
                  className={row + " mt-3 border-t border-line pt-4 text-small"}
                >
                  Assets <MoneyAmount cents={p.assets} size="row" />
                  Debts <MoneyAmount cents={p.debts} size="row" />
                </div>
              )}
            </Panel>
          </div>
          {p.account ? (
            <Section title="Account activity">
              <TransactionList
                today={p.today}
                txns={p.activity}
                onSelect={p.onTransaction}
                headingLevel={3}
                empty={<p>No activity in this period.</p>}
              />
            </Section>
          ) : (
            <div className="grid min-w-0 gap-6">
              {p.groups.map((g) => (
                <Section title={g.name} key={g.name}>
                  <Panel className={list}>
                    {g.accounts.map((a) => (
                      <button
                        key={a.id}
                        className="flex w-full items-center justify-between gap-3 py-4 text-left hover:bg-hover"
                        onClick={() => p.onAccount(a)}
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium">
                            {a.name}
                          </span>
                          <span className={meta}>
                            {a.balance === null && !a.foreignBalance
                              ? "Balance unknown · "
                              : ""}
                            {a.asOf} {a.note}
                          </span>
                          {a.limit && (
                            <span className={"block " + meta}>
                              {a.usage} of <MoneyAmount cents={a.limit} /> used
                            </span>
                          )}
                        </span>
                        {a.foreignBalance ? (
                          <span className="tabular whitespace-nowrap">
                            {a.foreignBalance}
                          </span>
                        ) : (
                          <MoneyAmount cents={a.balance} size="row" />
                        )}
                      </button>
                    ))}
                  </Panel>
                </Section>
              ))}
            </div>
          )}
          {!!p.holdings.length && (
            <Section
              className="xl:col-span-2"
              title="Holdings"
              action={
                !p.account && (
                  <Switch
                    label="Combine by security"
                    checked={p.combined}
                    onChange={p.onCombine}
                  />
                )
              }
            >
              <Panel className="overflow-hidden">
                <DataTable
                  caption="Investment holdings"
                  rows={p.holdings}
                  rowKey={(h) => h.id}
                  columns={[
                    {
                      key: "name",
                      header: "Security",
                      cell: (h) => (
                        <>
                          <span className="block max-w-40 truncate">
                            {h.name}
                          </span>
                          <span className={"block sm:hidden " + meta}>
                            Cost <MoneyAmount cents={h.cost} />
                            <br />
                            Gain <MoneyAmount cents={h.gain} kind="delta" />
                          </span>
                        </>
                      ),
                    },
                    ...(["value", "cost", "gain"] as const).map((key) => ({
                      key,
                      header: key[0]!.toUpperCase() + key.slice(1),
                      numeric: true,
                      wide: key !== "value",
                      sort: (h: Holding) => h[key] ?? -Infinity,
                      cell: (h: Holding) => (
                        <MoneyAmount
                          cents={h[key]}
                          kind={key === "gain" ? "delta" : "balance"}
                        />
                      ),
                    })),
                  ]}
                />
              </Panel>
              <p className={"mt-2 " + meta}>
                A dash means the bank hasn’t supplied that figure.
              </p>
            </Section>
          )}
        </div>
      </Content>
      <Drawer
        title={p.account ? "Manage account" : "Add a manual account"}
        open={editing}
        onOpenChange={edit}
      >
        {editing && (
          <AccountEditor
            today={p.today}
            account={p.account}
            save={(change) => {
              p.onManage(change, p.account);
              edit(false);
            }}
          />
        )}
      </Drawer>
    </>
  );
}
