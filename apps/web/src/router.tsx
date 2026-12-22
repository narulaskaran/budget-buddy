import {
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { ErrorPage } from "@/routes/error-page";
import { NotFound } from "@/routes/not-found";
import * as screen from "@/routes/screens";
import { SettingsScreen } from "@/routes/settings";
import { AppShell } from "@/shell/app-shell";

const root = createRootRoute({ component: AppShell });

const page = <const Path extends string>(
  path: Path,
  title: string,
  component: () => React.ReactNode,
) =>
  createRoute({
    getParentRoute: () => root,
    path,
    component,
    staticData: { title },
  });

const routeTree = root.addChildren([
  page("/", "Overview", screen.OverviewScreen),
  page("/transactions", "Transactions", screen.TransactionsScreen),
  page("/budgets", "Budgets", screen.BudgetsScreen),
  page("/recurring", "Recurring", screen.RecurringScreen),
  page("/accounts", "Accounts", screen.AccountsScreen),
  page("/cash-flow", "Cash flow", screen.CashFlowScreen),
  page("/dashboards", "Dashboards", screen.DashboardsScreen),
  page("/rules", "Rules", screen.RulesScreen),
  page("/connections", "Connections", screen.ConnectionsScreen),
  page("/settings", "Settings", SettingsScreen),
]);

export const router = createRouter({
  routeTree,
  defaultNotFoundComponent: NotFound,
  defaultErrorComponent: ErrorPage,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
  interface StaticDataRouteOption {
    title?: string;
  }
}
