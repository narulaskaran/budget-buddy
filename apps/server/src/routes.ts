import type { App, AppDeps } from "./app.ts";
import { registerAccounts } from "./routes/accounts.ts";
import { registerActivity } from "./routes/activity.ts";
import { registerAgents } from "./routes/agents.ts";
import { registerAnalytics } from "./routes/analytics.ts";
import { registerBudgets } from "./routes/budgets.ts";
import { registerBackups } from "./routes/backups.ts";
import { registerCategories } from "./routes/categories.ts";
import { registerDashboards } from "./routes/dashboards.ts";
import { registerDemo } from "./routes/demo.ts";
import { registerConnections } from "./routes/connections.ts";
import { registerExports } from "./routes/exports.ts";
import { registerHealth } from "./routes/health.ts";
import { registerHoldings } from "./routes/holdings.ts";
import { registerLearning } from "./routes/learning.ts";
import { registerMail } from "./routes/mail.ts";
import { registerMonths } from "./routes/months.ts";
import { registerNetWorth } from "./routes/net-worth.ts";
import { registerOverview } from "./routes/overview.ts";
import { registerReview } from "./routes/review.ts";
import { registerRecurring } from "./routes/recurring.ts";
import { registerScheduled } from "./routes/scheduled.ts";
import { registerRules } from "./routes/rules.ts";
import { registerStartDate } from "./routes/start-date.ts";
import { registerStatus } from "./routes/status.ts";
import { registerSync } from "./routes/sync.ts";
import { registerTags } from "./routes/tags.ts";
import { registerTransactions } from "./routes/transactions.ts";
import { registerViews } from "./routes/views.ts";
import { registerWebhook } from "./routes/webhook.ts";

const registers = [
  registerAccounts,
  registerActivity,
  registerAgents,
  registerAnalytics,
  registerBudgets,
  registerBackups,
  registerCategories,
  registerDashboards,
  registerDemo,
  registerConnections,
  registerExports,
  registerHealth,
  registerHoldings,
  registerLearning,
  registerMail,
  registerMonths,
  registerNetWorth,
  registerOverview,
  registerReview,
  registerRecurring,
  registerScheduled,
  registerRules,
  registerStartDate,
  registerStatus,
  registerSync,
  registerTags,
  registerTransactions,
  registerViews,
  registerWebhook,
] as const;

export function registerRoutes(app: App, deps: AppDeps) {
  for (const register of registers) register(app, deps);
}
