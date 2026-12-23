import {
  AccountsIcon,
  BudgetsIcon,
  CashFlowIcon,
  ConnectionsIcon,
  DashboardsIcon,
  OverviewIcon,
  RecurringIcon,
  RulesIcon,
  SettingsIcon,
  TransactionsIcon,
  ViewsIcon,
} from "@/components/icons";

export const screens = [
  {
    to: "/",
    label: "Overview",
    icon: OverviewIcon,
    about: "This month at a glance",
    key: "o",
  },
  {
    to: "/transactions",
    label: "Transactions",
    icon: TransactionsIcon,
    about: "The ledger and what to review",
    key: "t",
  },
  {
    to: "/budgets",
    label: "Budgets",
    icon: BudgetsIcon,
    about: "Monthly amounts and pace",
    key: "b",
  },
  {
    to: "/recurring",
    label: "Recurring",
    icon: RecurringIcon,
    about: "Bills and subscriptions",
    key: "r",
  },
  {
    to: "/accounts",
    label: "Accounts",
    icon: AccountsIcon,
    about: "Balances and net worth",
    key: "a",
  },
  {
    to: "/cash-flow",
    label: "Cash flow",
    icon: CashFlowIcon,
    about: "Money in and out",
    key: "f",
  },
  {
    to: "/dashboards",
    label: "Dashboards",
    icon: DashboardsIcon,
    about: "Your saved charts",
    key: "d",
  },
  {
    to: "/views",
    label: "Saved views",
    icon: ViewsIcon,
    about: "Questions you asked, kept",
    key: "v",
  },
  {
    to: "/rules",
    label: "Rules",
    icon: RulesIcon,
    about: "Automatic filing",
    key: "u",
  },
  {
    to: "/connections",
    label: "Connections",
    icon: ConnectionsIcon,
    about: "Banks and their health",
    key: "c",
  },
  {
    to: "/settings",
    label: "Settings",
    icon: SettingsIcon,
    about: "Appearance, keys and backups",
    key: "s",
  },
] as const;

/** How the desktop's column groups them: every day, now and then, upkeep. */
export const groups = [
  screens.slice(0, 5),
  screens.slice(5, 8),
  screens.slice(8, 10),
] as const;
export const settings = screens[10];

export type Screen = (typeof screens)[number];
