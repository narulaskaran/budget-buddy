// The screens before there is data: each says what will be here and what to do
// next. Each becomes its own file as its backlog item builds it.
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { CashFlowArt, DashboardsArt, OverviewArt } from "@/shell/art";
import { WaysIn } from "@/screens/connections/welcome";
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
    actions={<WaysIn />}
  >
    Once a bank is connected you’ll see what’s free to spend, how you’re pacing
    and the few things that need a look. Or look around a made-up household
    first: it stays apart from your own data, and one click leaves it.
  </Empty>
);

export { BudgetsScreen } from "@/screens/budgets/screen";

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
