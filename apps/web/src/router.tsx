import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from "@tanstack/react-router";
import { ErrorPage } from "@/routes/error-page";
import { NotFound } from "@/routes/not-found";
import { PendingPage } from "@/routes/pending";
import { crossBoundary } from "@/lib/boundary";
import { watchHistory } from "@/lib/history";
import { AppShell } from "@/shell/app-shell";

// Screens load with their route, so the first page does not carry every other.
const accounts = () => import("@/screens/accounts/screen");

const root = createRootRoute({
  component: AppShell,
  beforeLoad: ({ location, preload }) =>
    preload ? undefined : crossBoundary(location),
});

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

// The ledger's filters are in its address, and its detail has an address of its
// own, drawn over the list so that the list keeps its place.
const transactions = createRoute({
  getParentRoute: () => root,
  path: "/transactions",
  component: lazyRouteComponent(() => import("@/screens/transactions/screen")),
  staticData: { title: "Transactions" },
  validateSearch: (search: Record<string, unknown>): Record<string, string> =>
    Object.fromEntries(
      Object.entries(search).map(([key, value]) => [key, String(value)]),
    ),
});
const transaction = createRoute({
  getParentRoute: () => transactions,
  path: "$id",
  component: lazyRouteComponent(() => import("@/screens/transactions/detail")),
  staticData: { title: "Transaction" },
});

// The dates, the switches and the categories compared are all in the address.
const cashFlow = createRoute({
  getParentRoute: () => root,
  path: "/cash-flow",
  component: lazyRouteComponent(() => import("@/screens/cash-flow/screen")),
  staticData: { title: "Cash flow" },
  validateSearch: (search: Record<string, unknown>): Record<string, string> =>
    Object.fromEntries(
      Object.entries(search).map(([key, value]) => [key, String(value)]),
    ),
});

// The month's filter is in the address; a bill and the add form have addresses
// of their own, drawn over the list so that it keeps its place.
const recurring = createRoute({
  getParentRoute: () => root,
  path: "/recurring",
  component: lazyRouteComponent(() => import("@/screens/recurring/screen")),
  staticData: { title: "Recurring" },
  validateSearch: (search: Record<string, unknown>): Record<string, string> =>
    Object.fromEntries(
      Object.entries(search).map(([key, value]) => [key, String(value)]),
    ),
});
const addBill = createRoute({
  getParentRoute: () => recurring,
  path: "new",
  component: lazyRouteComponent(() => import("@/screens/recurring/add")),
  staticData: { title: "Add bill" },
});
const scheduleCharge = createRoute({
  getParentRoute: () => recurring,
  path: "schedule",
  component: lazyRouteComponent(() => import("@/screens/recurring/schedule")),
  staticData: { title: "Schedule a charge" },
});
const bill = createRoute({
  getParentRoute: () => recurring,
  path: "$id",
  component: lazyRouteComponent(() => import("@/screens/recurring/detail")),
  staticData: { title: "Bill" },
});

// A view being changed is in the address, until it is saved.
const views = () => import("@/screens/views/screen");
const view = createRoute({
  getParentRoute: () => root,
  path: "/views/$viewId",
  component: lazyRouteComponent(views),
  staticData: { title: "View" },
  validateSearch: (search: Record<string, unknown>): { draft?: string } =>
    typeof search.draft === "string" ? { draft: search.draft } : {},
});

// Dates that stand in for every view's own are in the address.
const dashboards = <const Path extends string>(path: Path) =>
  createRoute({
    getParentRoute: () => root,
    path,
    component: lazyRouteComponent(() => import("@/screens/dashboards/screen")),
    staticData: { title: "Dashboards" },
    validateSearch: (search: Record<string, unknown>): { dates?: string } =>
      typeof search.dates === "string" ? { dates: search.dates } : {},
  });

const routeTree = root.addChildren([
  page(
    "/",
    "Overview",
    lazyRouteComponent(() => import("@/screens/overview/screen")),
  ),
  transactions.addChildren([transaction]),
  createRoute({
    getParentRoute: () => root,
    path: "/budgets",
    component: lazyRouteComponent(() => import("@/screens/budgets/screen")),
    // The month on screen is in the address; anything else means today's.
    validateSearch: (
      search: Record<string, unknown>,
    ): Record<string, string> =>
      typeof search.month === "string" &&
      /^\d{4}-(0[1-9]|1[0-2])$/.test(search.month)
        ? { month: search.month }
        : {},
    staticData: { title: "Budgets" },
  }),
  recurring.addChildren([addBill, scheduleCharge, bill]),
  page(
    "/accounts",
    "Accounts",
    lazyRouteComponent(() =>
      accounts().then((mod) => ({ default: mod.AccountsScreen })),
    ),
  ),
  page(
    "/accounts/$accountId",
    "Account",
    lazyRouteComponent(() =>
      accounts().then((mod) => ({ default: mod.AccountScreen })),
    ),
  ),
  cashFlow,
  dashboards("/dashboards"),
  dashboards("/dashboards/$dashboardId"),
  page(
    "/views",
    "Saved views",
    lazyRouteComponent(() =>
      views().then((mod) => ({ default: mod.ViewsScreen })),
    ),
  ),
  view,
  page(
    "/rules",
    "Rules",
    lazyRouteComponent(() => import("@/screens/rules/screen")),
  ),
  page(
    "/connections",
    "Connections",
    lazyRouteComponent(() => import("@/screens/connections/screen")),
  ),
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
  // Plain `key=value`, as the API spells its filters.
  parseSearch: (text) => Object.fromEntries(new URLSearchParams(text)),
  stringifySearch: (search) => {
    const text = new URLSearchParams(
      search as Record<string, string>,
    ).toString();
    return text && `?${text}`;
  },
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
