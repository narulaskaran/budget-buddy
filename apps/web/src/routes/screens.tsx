// The screens before there is data: each says what will be here and what to do
// next. Each becomes its own file as its backlog item builds it.
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import {
  AccountsArt,
  BudgetsArt,
  CashFlowArt,
  DashboardsArt,
  OverviewArt,
  RecurringArt,
  RulesArt,
  SlotsArt,
  TransactionsArt,
} from "@/shell/art";
import { PageHeader } from "@/shell/page-header";

const connect = (
  <Link to="/connections" className={buttonClass({ variant: "primary" })}>
    Connect a bank
  </Link>
);

function Empty({
  page,
  aside,
  art,
  title,
  children,
  actions,
}: {
  page: string;
  aside: string;
  art: ReactNode;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <>
      <PageHeader title={page} aside={aside} />
      <Panel>
        <EmptyState
          art={art}
          title={title}
          actions={actions}
          className="py-10 md:py-16"
        >
          {children}
        </EmptyState>
      </Panel>
    </>
  );
}

export const OverviewScreen = () => (
  <Empty
    page="Overview"
    aside="Am I okay this month?"
    art={<OverviewArt />}
    title="Your month, in one number"
    actions={connect}
  >
    Once a bank is connected you’ll see what’s free to spend, how you’re pacing
    and the few things that need a look.
  </Empty>
);

export const TransactionsScreen = () => (
  <Empty
    page="Transactions"
    aside="The household ledger."
    art={<TransactionsArt />}
    title="Every purchase, in one place"
    actions={connect}
  >
    Search it, filter it, and clear the To Review pile with a few keys.
    Connecting a bank brings in up to two years of history.
  </Empty>
);

export const BudgetsScreen = () => (
  <Empty
    page="Budgets"
    aside="A plan, kept honest by the calendar."
    art={<BudgetsArt />}
    title="Give your money a job"
    actions={connect}
  >
    Set a monthly amount for groceries, dining or anything else, and see at a
    glance whether today is early or late to have spent it. Budgets count real
    transactions, so start with a bank.
  </Empty>
);

export const RecurringScreen = () => (
  <Empty
    page="Recurring"
    aside="Bills, before they surprise you."
    art={<RecurringArt />}
    title="Rent, subscriptions and the rest"
    actions={connect}
  >
    Repeating payments are spotted in your history, with what’s still due this
    month and any price that has gone up.
  </Empty>
);

export const AccountsScreen = () => (
  <Empty
    page="Accounts"
    aside="Everything you own and owe."
    art={<AccountsArt />}
    title="Your net worth will grow a line here"
    actions={connect}
  >
    Balances and when they were read, card use, and holdings appear after your
    first bank connection.
  </Empty>
);

export const CashFlowScreen = () => (
  <Empty
    page="Cash flow"
    aside="Where it came from, where it went."
    art={<CashFlowArt />}
    title="Follow the money"
    actions={connect}
  >
    A flow from income to spending, and trends by category, for any dates you
    like. It needs some transactions first.
  </Empty>
);

export const DashboardsScreen = () => (
  <Empty
    page="Dashboards"
    aside="Your own view of the numbers."
    art={<DashboardsArt />}
    title="Pin the questions you keep asking"
    actions={
      <Link to="/transactions" className={buttonClass()}>
        Go to Transactions
      </Link>
    }
  >
    Save a question, such as dining by month, and keep it here as a chart or a
    table. Start by filtering your transactions.
  </Empty>
);

export const RulesScreen = () => (
  <Empty
    page="Rules"
    aside="Teach it once."
    art={<RulesArt />}
    title="Let the filing do itself"
    actions={
      <Link to="/transactions" className={buttonClass()}>
        Go to Transactions
      </Link>
    }
  >
    A rule reads like a sentence: anything from Corner Cup is Dining. You’ll
    preview every change before it happens, and can undo it.
  </Empty>
);

const steps = [
  <>
    Add <code className="font-semibold">PLAID_CLIENT_ID</code> and{" "}
    <code className="font-semibold">PLAID_SECRET</code> to your{" "}
    <code className="font-semibold">.env</code> file.
  </>,
  <>Restart the container so it reads them.</>,
  <>Link your bank from here, on a computer.</>,
];

export const ConnectionsScreen = () => (
  <>
    <PageHeader
      title="Connections"
      aside="Ten logins, for life. Spend them well."
    />
    <Panel>
      <EmptyState
        art={<SlotsArt />}
        title="No banks connected yet"
        className="pb-4"
      >
        Banks connect through Plaid with your own keys. A trial allows ten
        logins ever; repairing one is free, removing one doesn’t give it back.
      </EmptyState>
      <ol className="mx-auto flex max-w-md flex-col gap-3 px-6 pb-10">
        {steps.map((step, index) => (
          <li key={index} className="flex items-start gap-3">
            <span className="tabular flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-wash font-serif font-semibold text-accent-ink">
              {index + 1}
            </span>
            <span className="min-w-0 pt-0.5 break-words">{step}</span>
          </li>
        ))}
      </ol>
    </Panel>
  </>
);
