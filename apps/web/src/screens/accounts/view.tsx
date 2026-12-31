import { Link } from "@tanstack/react-router";
import { useId, useState, type ReactNode } from "react";
import { TrendChart } from "@/charts/trend-chart";
import { DataTable } from "@/components/data-table";
import { MoneyAmount } from "@/components/money-amount";
import { TransactionList } from "@/components/transaction-list";
import { AddLabel, Button, buttonClass } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Switch } from "@/components/ui/field";
import { Rows, Section } from "@/components/ui/panel";
import { Statement } from "@/components/statement";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { fullDate, shortDate } from "@/lib/date";
import { compactMoney, formatMoney, type MoneyKind } from "@/lib/money";
import { AccountsArt } from "@/shell/art";
import { PageHeader } from "@/shell/page-header";
import type { Txn } from "@/types";
import { Content, meta, row, type Status } from "../shared";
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
  currency?: string;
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

/** "Mar 10", with the year when it isn't this one. */
export const day = (date: string, today: string) =>
  date.slice(0, 4) === today.slice(0, 4) ? shortDate(date) : fullDate(date);

/** Money in the account's own currency, as plain text: the sign by the figure. */
export const written = (
  cents: number | null,
  currency?: string,
  kind: MoneyKind = "balance",
) =>
  currency && cents !== null
    ? `${currency} ${formatMoney(cents, kind).replace("$", "")}`
    : formatMoney(cents, kind);

function Amount({
  cents,
  currency,
  size = "row",
  kind,
}: {
  kind?: MoneyKind;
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
            : "tabular block text-figure-lg"
        }
      >
        {written(cents, currency, kind)}
      </span>
    );
  return <MoneyAmount cents={cents} size={size} kind={kind} />;
}

/** "25% of $8,000 limit used", in the account's currency. */
function Usage({ account: a }: { account: Account }) {
  return (
    <>
      {a.usage} of{" "}
      {a.currency ? (
        written(a.limit!, a.currency)
      ) : (
        <MoneyAmount cents={a.limit!} display="auto" />
      )}{" "}
      limit used
    </>
  );
}

function AccountRow({ account: a }: { account: Account }) {
  return (
    <Link
      to="/accounts/$accountId"
      params={{ accountId: a.id }}
      data-account={a.id}
      className="open-row flex w-full items-center justify-between gap-3 py-2.5 text-left"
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
            <Usage account={a} />
          </span>
        )}
      </span>
      <Amount cents={a.balance} currency={a.currency} />
    </Link>
  );
}

/** One kind of account, with its total when there are several to add up. */
function AccountGroup({
  name,
  accounts,
}: {
  name: string;
  accounts: Account[];
}) {
  const id = useId();
  const sum =
    accounts.length > 1 &&
    accounts.every((a) => a.balance !== null && !a.currency)
      ? accounts.reduce((total, a) => total + a.balance!, 0)
      : null;
  return (
    <section aria-labelledby={id}>
      <header className={row + " mb-1.5 min-h-8"}>
        <h2 id={id} className="text-heading">
          {name}
        </h2>
        {sum !== null && (
          <span className="text-small text-ink-3" data-group-total="">
            <MoneyAmount cents={sum} />
          </span>
        )}
      </header>
      <Rows className="divide-y divide-line border-b border-b-line">
        {accounts.map((account) => (
          <AccountRow key={account.id} account={account} />
        ))}
      </Rows>
    </section>
  );
}

function ActivityRows({
  rows,
  currency,
  today,
}: {
  today: string;
  rows: Activity[];
  currency?: string;
}) {
  return (
    <Rows>
      <ul className="divide-y divide-line border-b border-line">
        {rows.map((item) => (
          <li
            key={item.id}
            className="flex min-h-15 items-center justify-between gap-3 py-2"
          >
            <span className="min-w-0">
              <span className="block truncate font-medium">{item.title}</span>
              <span className={meta}>{day(item.date, today)}</span>
            </span>
            {currency ? (
              <Amount cents={item.amount} currency={currency} kind="delta" />
            ) : (
              <MoneyAmount cents={item.amount} kind="flow" size="row" />
            )}
          </li>
        ))}
      </ul>
    </Rows>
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

const grid =
  "grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-x-10";

function Loading() {
  return (
    <div className="grid gap-8" role="status" aria-label="Loading">
      <Statement aria-hidden>
        <Skeleton className="h-4 w-24" />
        <Skeleton className="mt-2 h-14 w-64" />
        <Skeleton className="mt-2 h-4 w-56" />
      </Statement>
      <div className={grid}>
        <Skeleton className="h-120 rounded-panel" />
        <Skeleton className="h-104 rounded-panel max-lg:hidden" />
      </div>
    </div>
  );
}

export function Accounts(p: AccountsProps) {
  const [editing, edit] = useState(false);
  const add = (
    <Button variant="primary" size="sm" onClick={() => edit(true)}>
      <AddLabel item="account" />
    </Button>
  );
  const a = p.account;
  const estimates = p.estimated?.some(Boolean);
  const holdings = !!p.holdings.length && (
    <Section
      className={a ? "min-w-0" : "lg:col-span-2"}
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
      <Rows className="overflow-hidden border-b border-b-line">
        <DataTable
          open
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
                    Cost <Amount cents={h.cost} currency={h.currency} />
                    <br />
                    Gain{" "}
                    <Amount cents={h.gain} currency={h.currency} kind="delta" />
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
                  <Amount
                    cents={h[key]}
                    currency={h.currency}
                    kind={key === "gain" ? "delta" : "balance"}
                  />
                </span>
              ),
            })),
          ]}
        />
      </Rows>
      <p className={"mt-2 " + meta}>
        A dash means the bank hasn’t supplied that figure.
      </p>
    </Section>
  );
  return (
    <>
      <PageHeader
        title={p.title}
        back={
          a && (
            <Button size="sm" onClick={() => p.onAccount()}>
              ← Accounts
            </Button>
          )
        }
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
            <Button onClick={() => edit(true)}>
              <AddLabel item="account" />
            </Button>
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
        <div className="grid min-w-0 gap-8">
          <Statement
            aria-label={a ? "Balance" : "Net worth"}
            className="flex flex-wrap items-end justify-between gap-x-12 gap-y-4"
          >
            <div className="min-w-0">
              <p className="font-medium">
                {a
                  ? [
                      "Balance",
                      a.asOf,
                      a.note,
                      a.closedDate && "Closed " + day(a.closedDate, p.today),
                      a.hidden && "Hidden",
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "Net worth"}
              </p>
              <div className="mt-1" data-figure="balance">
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
                    written(p.delta, a.currency, "delta")
                  ) : (
                    <MoneyAmount kind="delta" cents={p.delta} />
                  )}{" "}
                  since {day(p.since, p.today)}
                </p>
              )}
              {!!a?.limit && (
                <p className={meta}>
                  <Usage account={a} />
                </p>
              )}
              {a?.currency && (
                <p className="mt-2 text-aside">
                  In {a.currency}, so it is left out of your totals.
                </p>
              )}
              {p.notice && <p className="mt-2 text-aside">{p.notice}</p>}
            </div>
            {!a && (
              <dl className="flex gap-x-10 gap-y-3 max-sm:w-full max-sm:border-t max-sm:border-line-strong max-sm:pt-3">
                <div data-figure="assets">
                  <dt className={meta}>Assets</dt>
                  <dd>
                    <MoneyAmount cents={p.assets} size="figure" />
                  </dd>
                </div>
                <div data-figure="debts">
                  <dt className={meta}>Debts</dt>
                  <dd>
                    <MoneyAmount cents={p.debts} size="figure" />
                  </dd>
                </div>
              </dl>
            )}
          </Statement>
          <div className={grid}>
            <div className="grid min-w-0 gap-8">
              {a ? (
                <>
                  {!!p.activity?.rows.length && (
                    <Section title={p.activity.title}>
                      <ActivityRows
                        rows={p.activity.rows}
                        currency={a.currency}
                        today={p.today}
                      />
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
                        empty={
                          <p className={meta}>No transactions here yet.</p>
                        }
                      />
                    </Section>
                  )}
                  {p.allTransactions}
                </>
              ) : (
                <>
                  {!!p.groups.length && (
                    <div className="grid gap-6">
                      {p.groups.map((g) => (
                        <AccountGroup key={g.name} {...g} />
                      ))}
                    </div>
                  )}
                  {!!p.away?.length && (
                    <Section title="Hidden and closed">
                      {[
                        {
                          rows: p.away.filter((x) => !x.currency),
                          note: "Their balances still count in net worth.",
                        },
                        {
                          rows: p.away.filter((x) => x.currency),
                          note: "Outside USD, so not counted in net worth.",
                        },
                      ].map(
                        ({ rows, note }) =>
                          !!rows.length && (
                            <div key={note} className="not-first:mt-4">
                              <Rows className="divide-y divide-line border-b border-b-line">
                                {rows.map((account) => (
                                  <AccountRow
                                    key={account.id}
                                    account={account}
                                  />
                                ))}
                              </Rows>
                              <p className={"mt-2 " + meta}>{note}</p>
                            </div>
                          ),
                      )}
                    </Section>
                  )}
                </>
              )}
            </div>
            <div className="grid min-w-0 gap-8">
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
                      ? `The history starts at ${day(p.since, p.today)}. A line appears as more balances are read.`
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

              {!a && !!p.changes?.length && p.since && (
                <div>
                  <h2 className="mb-1.5 text-heading">
                    What changed since {day(p.since, p.today)}
                  </h2>
                  <dl className="divide-y divide-line border-y border-line border-t-line-strong">
                    {p.changes.map((change) => (
                      <div
                        key={change.label}
                        className={row + " min-h-11 py-1"}
                      >
                        <dt className="text-ink-2">{change.label}</dt>
                        <dd>
                          <MoneyAmount cents={change.cents} kind="delta" />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              {a && holdings}
            </div>
            {!a && holdings}
          </div>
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
