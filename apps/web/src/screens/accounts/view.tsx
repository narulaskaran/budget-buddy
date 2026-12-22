import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { TrendChart } from "@/charts/trend-chart";
import { DataTable } from "@/components/data-table";
import { MoneyAmount } from "@/components/money-amount";
import { TransactionList } from "@/components/transaction-list";
import { Button, buttonClass } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Switch } from "@/components/ui/field";
import { Panel, Section } from "@/components/ui/panel";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { shortDate } from "@/lib/date";
import { compactMoney, formatMoney } from "@/lib/money";
import { AccountsArt } from "@/shell/art";
import { PageHeader } from "@/shell/page-header";
import type { Txn } from "@/types";
import { Content, list, meta, row, type Status } from "../shared";
import { AccountEditor, type AccountChange } from "./editor";

export type Account = {
  id: string;
  name: string;
  /** The bank's own name, when the person has given another. */
  bankName?: string;
  manual?: string;
  hidden?: boolean;
  closed?: boolean;
  closedDate?: string;
  /** "As of Mar 10", or that there is no balance yet. */
  asOf: string;
  balance: number | null;
  estimated?: boolean;
  /** A debt is typed as an amount owed and stored below zero. */
  debt?: boolean;
  note?: string;
  limit?: number;
  usage?: string;
  /** Three letters, when the account is not in dollars. */
  currency?: string;
};
export type Holding = {
  id: string;
  name: string;
  detail?: string;
  value: number | null;
  cost: number | null;
  gain: number | null;
};
export type Activity = {
  id: string;
  title: string;
  date: string;
  amount: number;
};
export type ChangeRow = { label: string; cents: number };
export type AccountsProps = Status & {
  groups: { name: string; accounts: Account[] }[];
  /** Hidden and closed accounts, kept in reach. */
  away?: Account[];
  title: string;
  balance: number | null;
  assets: number;
  debts: number;
  delta: number | null;
  /** The day the change is counted from. */
  since?: string;
  changes?: ChangeRow[];
  notice?: string;
  months: string[];
  history: (number | null)[];
  estimated?: boolean[];
  range: string;
  onRange: (v: string) => void;
  account?: Account;
  onAccount: (a?: Account) => void;
  onManage: (change: AccountChange, a?: Account) => void;
  holdings: Holding[];
  combined: boolean;
  onCombine: (v: boolean) => void;
  /** The account's latest transactions. */
  transactions: Txn[];
  /** Investment activity, or rows in a currency the ledger can't write. */
  activity?: { title: string; rows: Activity[]; more?: () => void };
  /** The way to the Transactions screen with this account set. */
  allTransactions?: ReactNode;
  today: string;
};

/** Money in the account's own currency, as plain text. */
export const written = (cents: number | null, currency?: string) =>
  currency && cents !== null
    ? `${currency} ${formatMoney(cents).replace("$", "")}`
    : formatMoney(cents);

function Amount({
  cents,
  currency,
  size = "row",
}: {
  cents: number | null;
  currency?: string;
  size?: "row" | "headline" | "large";
}) {
  if (currency && cents !== null)
    return (
      <span
        data-money
        className={
          size === "row"
            ? "tabular font-semibold whitespace-nowrap"
            : "tabular block font-serif text-figure-lg"
        }
      >
        {written(cents, currency)}
      </span>
    );
  return <MoneyAmount cents={cents} size={size} />;
}

function AccountRow({ account: a }: { account: Account }) {
  return (
    <Link
      to="/accounts/$accountId"
      params={{ accountId: a.id }}
      data-account={a.id}
      className="flex w-full items-center justify-between gap-3 py-4 text-left hover:bg-hover"
    >
      <span className="min-w-0">
        <span className="block truncate font-medium">{a.name}</span>
        <span className={"block " + meta}>
          {[
            a.balance === null && "Balance unknown",
            a.asOf,
            a.note,
            a.closed && "Closed",
            a.hidden && "Hidden",
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {!!a.limit && (
          <span className={"block " + meta}>
            {a.usage} of <MoneyAmount cents={a.limit} display="auto" /> limit
            used
          </span>
        )}
      </span>
      <Amount cents={a.balance} currency={a.currency} />
    </Link>
  );
}

function ActivityRows({
  rows,
  currency,
}: {
  rows: Activity[];
  currency?: string;
}) {
  return (
    <Panel className={list}>
      <ul className="divide-y divide-line">
        {rows.map((item) => (
          <li
            key={item.id}
            className="flex min-h-15 items-center justify-between gap-3 py-2"
          >
            <span className="min-w-0">
              <span className="block truncate font-medium">{item.title}</span>
              <span className={meta}>{shortDate(item.date)}</span>
            </span>
            {currency ? (
              <Amount cents={item.amount} currency={currency} />
            ) : (
              <MoneyAmount cents={item.amount} kind="flow" size="row" />
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Says in words and in the same strokes what the chart's two lines mean. */
function EstimateKey() {
  return (
    <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-micro text-ink-2">
      {[
        ["4 4", "Estimated from transactions"],
        ["", "Read from the account"],
      ].map(([dash, label]) => (
        <span key={label} className="flex items-center gap-2">
          <svg aria-hidden="true" width="26" height="8" viewBox="0 0 26 8">
            <line
              x1="0"
              y1="4"
              x2="26"
              y2="4"
              stroke="var(--chart-1)"
              strokeWidth="2.5"
              strokeDasharray={dash}
            />
          </svg>
          {label}
        </span>
      ))}
    </p>
  );
}

const grid = "grid items-start gap-8 xl:grid-cols-[5fr_4fr]";

function Loading() {
  return (
    <div className={grid} role="status" aria-label="Loading">
      <div className="grid min-w-0 gap-6">
        <div>
          <Skeleton className="h-4 w-24" />
          <Skeleton className="mt-3 h-20 w-3/4 max-w-96" />
          <Skeleton className="mt-2 h-4 w-56" />
        </div>
        <Skeleton className="h-104 rounded-panel" />
      </div>
      <div className="grid min-w-0 gap-6">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-32 rounded-panel" />
        ))}
      </div>
    </div>
  );
}

export function Accounts(p: AccountsProps) {
  const [editing, edit] = useState(false);
  const add = (
    <Button variant="primary" size="sm" onClick={() => edit(true)}>
      Add account
    </Button>
  );
  const a = p.account;
  const estimates = p.estimated?.some(Boolean);
  const holdings = !!p.holdings.length && (
    <Section
      className={a ? "min-w-0" : "xl:col-span-2"}
      title="Holdings"
      action={
        !a && (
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
              sort: (h: Holding) => h.name,
              cell: (h) => (
                <>
                  <span className="block truncate font-medium" title={h.name}>
                    {h.name}
                  </span>
                  {h.detail && (
                    <span className={"block truncate " + meta}>{h.detail}</span>
                  )}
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
                <span data-holding={key}>
                  <MoneyAmount
                    cents={h[key]}
                    kind={key === "gain" ? "delta" : "balance"}
                  />
                </span>
              ),
            })),
          ]}
        />
      </Panel>
      <p className={"mt-2 " + meta}>
        A dash means the bank hasn’t supplied that figure.
      </p>
    </Section>
  );
  return (
    <>
      {a && (
        <Button className="mb-3" size="sm" onClick={() => p.onAccount()}>
          ← Accounts
        </Button>
      )}
      <PageHeader
        title={p.title}
        actions={
          p.status !== "ready" ? undefined : a ? (
            <Button onClick={() => edit(true)}>Manage account</Button>
          ) : (
            add
          )
        }
      />
      <Content
        {...p}
        empty="Your net worth will grow a line here"
        action={
          <div className="flex flex-wrap justify-center gap-3">
            <Link
              to="/connections"
              className={buttonClass({ variant: "primary" })}
            >
              Connect a bank
            </Link>
            <Button onClick={() => edit(true)}>Add account</Button>
          </div>
        }
        loading={<Loading />}
        art={<AccountsArt />}
        hint={
          <>
            Balances and when they were read, card use, and holdings appear
            after your first bank connection.
          </>
        }
      >
        <div className={grid}>
          <div className="grid min-w-0 gap-6">
            <div>
              <p className={meta}>
                {a
                  ? [
                      "Balance",
                      a.asOf,
                      a.note,
                      a.closedDate && "Closed " + shortDate(a.closedDate),
                      a.hidden && "Hidden",
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "Net worth"}
              </p>
              <div className="mt-3" data-figure="balance">
                {a?.currency ? (
                  <Amount
                    cents={p.balance}
                    currency={a.currency}
                    size="large"
                  />
                ) : (
                  <MoneyAmount
                    size={
                      Math.abs(p.balance ?? 0) < 10000000 ? "headline" : "large"
                    }
                    cents={p.balance}
                  />
                )}
              </div>
              {p.since && p.months.length > 1 && (
                <p className={"mt-1 " + meta} data-figure="change">
                  {a?.currency ? (
                    (p.delta !== null && p.delta > 0 ? "+" : "") +
                    written(p.delta, a.currency)
                  ) : (
                    <MoneyAmount kind="delta" cents={p.delta} />
                  )}{" "}
                  since {shortDate(p.since)}
                </p>
              )}
              {!!a?.limit && (
                <p className={meta}>
                  {a.usage} of <MoneyAmount cents={a.limit} display="auto" />{" "}
                  limit used
                </p>
              )}
              {a?.currency && (
                <p className="mt-2 text-aside">
                  In {a.currency}, so it is left out of your totals.
                </p>
              )}
              {p.notice && <p className="mt-2 text-aside">{p.notice}</p>}
            </div>
            <Panel className="min-w-0 p-4 md:p-6">
              <Section
                title={a ? "Balance history" : "Net worth over time"}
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
                  fitValues
                  months={p.months.length > 1 ? p.months : []}
                  empty={
                    p.since
                      ? `The history starts at ${shortDate(p.since)}. A line appears as more balances are read.`
                      : "Balances will draw a line here as they are read."
                  }
                  axis={
                    a?.currency
                      ? (cents) => compactMoney(cents).replace("$", "")
                      : undefined
                  }
                  series={[
                    {
                      name: a ? "Balance" : "Net worth",
                      cents: p.history,
                      estimated: p.estimated,
                    },
                  ]}
                  format={
                    a?.currency
                      ? (cents) => written(cents, a.currency)
                      : undefined
                  }
                  summary={p.title + " over time"}
                  height={208}
                />
                {estimates && p.months.length > 1 && <EstimateKey />}
              </Section>
              {!a && (
                <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4">
                  <div data-figure="assets">
                    <dt className={meta}>Assets</dt>
                    <dd>
                      <MoneyAmount cents={p.assets} size="figure" />
                    </dd>
                  </div>
                  <div data-figure="debts" className="text-right">
                    <dt className={meta}>Debts</dt>
                    <dd>
                      <MoneyAmount cents={p.debts} size="figure" />
                    </dd>
                  </div>
                </dl>
              )}
              {!a && !!p.changes?.length && p.since && (
                <div className="mt-4 border-t border-line pt-4">
                  <h3 className="text-small font-semibold">
                    What changed since {shortDate(p.since)}
                  </h3>
                  <dl className="mt-1 text-small">
                    {p.changes.map((change) => (
                      <div key={change.label} className={row + " py-1"}>
                        <dt className="text-ink-2">{change.label}</dt>
                        <dd>
                          <MoneyAmount cents={change.cents} kind="delta" />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
            </Panel>
            {a && holdings}
          </div>
          {a ? (
            <div className="grid min-w-0 gap-8">
              {!!p.activity?.rows.length && (
                <Section title={p.activity.title}>
                  <ActivityRows rows={p.activity.rows} currency={a.currency} />
                  {p.activity.more && (
                    <Button
                      className="mt-3"
                      size="sm"
                      onClick={p.activity.more}
                    >
                      Show more
                    </Button>
                  )}
                </Section>
              )}
              {(!!p.transactions.length || !p.activity?.rows.length) && (
                <Section title="Account activity">
                  <TransactionList
                    today={p.today}
                    txns={p.transactions}
                    headingLevel={3}
                    empty={<p className={meta}>No transactions here yet.</p>}
                  />
                </Section>
              )}
              {p.allTransactions}
            </div>
          ) : (
            <div className="grid min-w-0 gap-6">
              {p.groups.map((g) => (
                <Section title={g.name} key={g.name}>
                  <Panel className={list}>
                    {g.accounts.map((account) => (
                      <AccountRow key={account.id} account={account} />
                    ))}
                  </Panel>
                </Section>
              ))}
              {!!p.away?.length && (
                <Section title="Hidden and closed">
                  <Panel className={list}>
                    {p.away.map((account) => (
                      <AccountRow key={account.id} account={account} />
                    ))}
                  </Panel>
                  <p className={"mt-2 " + meta}>
                    Their balances still count in net worth.
                  </p>
                </Section>
              )}
            </div>
          )}
          {!a && holdings}
        </div>
      </Content>
      <Drawer
        title={a ? "Manage account" : "Add a manual account"}
        open={editing}
        onOpenChange={edit}
      >
        {editing && (
          <AccountEditor
            today={p.today}
            account={a}
            save={(change) => {
              p.onManage(change, a);
              edit(false);
            }}
          />
        )}
      </Drawer>
    </>
  );
}
