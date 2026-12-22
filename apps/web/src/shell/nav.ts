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

export type Screen = (typeof screens)[number];
