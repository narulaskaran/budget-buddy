import type { App, AppDeps } from "./app.ts";
import { registerAccounts } from "./routes/accounts.ts";
import { registerCategories } from "./routes/categories.ts";
import { registerHealth } from "./routes/health.ts";
import { registerHoldings } from "./routes/holdings.ts";
import { registerNetWorth } from "./routes/net-worth.ts";
import { registerStatus } from "./routes/status.ts";

const registers = [
  registerAccounts,
  registerCategories,
  registerHealth,
  registerHoldings,
  registerNetWorth,
  registerStatus,
] as const;

export function registerRoutes(app: App, deps: AppDeps) {
  for (const register of registers) register(app, deps);
}
