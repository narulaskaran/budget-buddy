// Two screens before there is data: what will be here and what to do next.
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { CashFlowArt, OverviewArt } from "@/shell/art";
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

export const OverviewFirstRun = () => (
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

export const CashFlowFirstRun = () => (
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
