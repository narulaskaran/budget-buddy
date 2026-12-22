import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from "@tanstack/react-router";
import { ErrorPage } from "@/routes/error-page";
import { NotFound } from "@/routes/not-found";
import { PendingPage } from "@/routes/pending";
import { watchHistory } from "@/lib/history";
import { AppShell } from "@/shell/app-shell";

// Screens load with their route, so the first page does not carry every other.
const screens = () => import("@/routes/screens");
const screen = <Name extends keyof typeof import("@/routes/screens")>(
  name: Name,
) =>
  lazyRouteComponent(() => screens().then((mod) => ({ default: mod[name] })));

const root = createRootRoute({ component: AppShell });

const page = <const Path extends string>(
  path: Path,
  title: string,
  component: React.FunctionComponent,
) =>
  createRoute({
    getParentRoute: () => root,
    path,
    component,
    staticData: { title },
  });

const routeTree = root.addChildren([
  page("/", "Overview", screen("OverviewScreen")),
  page("/transactions", "Transactions", screen("TransactionsScreen")),
  page("/budgets", "Budgets", screen("BudgetsScreen")),
  page("/recurring", "Recurring", screen("RecurringScreen")),
  page("/accounts", "Accounts", screen("AccountsScreen")),
  page("/cash-flow", "Cash flow", screen("CashFlowScreen")),
  page("/dashboards", "Dashboards", screen("DashboardsScreen")),
  page("/rules", "Rules", screen("RulesScreen")),
  page("/connections", "Connections", screen("ConnectionsScreen")),
  page(
    "/settings",
    "Settings",
    lazyRouteComponent(() =>
      import("@/routes/settings").then((mod) => ({
        default: mod.SettingsScreen,
      })),
    ),
  ),
  // Not in the navigation: the component gallery and the sample screen.
  page(
    "/gallery",
    "Gallery",
    lazyRouteComponent(() => import("@/gallery/gallery")),
  ),
  page(
    "/gallery/screens/$name",
    "Sample screens",
    lazyRouteComponent(() => import("@/gallery/screens")),
  ),
  page("/gallery/error", "Error page", () => {
    throw new Error("This page fails on purpose, to show the error screen.");
  }),
  page(
    "/gallery/sample-overview",
    "Sample Overview",
    lazyRouteComponent(() => import("@/sample/overview")),
  ),
]);

export const router = createRouter({
  routeTree,
  defaultNotFoundComponent: NotFound,
  defaultErrorComponent: ErrorPage,
  // A page whose code is slow to arrive shows its shape, never a blank.
  defaultPendingComponent: PendingPage,
  defaultPendingMs: 150,
  defaultPendingMinMs: 300,
});

watchHistory(router.history);

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
  interface StaticDataRouteOption {
    title?: string;
  }
}
