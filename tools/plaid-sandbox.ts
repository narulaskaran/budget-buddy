// `pnpm plaid:sandbox`: the connector contract against Plaid's Sandbox, which
// also records cleaned responses. Never part of a check.
import { spawnSync } from "node:child_process";

const { PLAID_ENV, PLAID_CLIENT_ID, PLAID_SECRET } = process.env;
function refuse(why: string): never {
  console.error(why);
  process.exit(1);
}
if (PLAID_ENV !== "sandbox")
  refuse("This runs against Sandbox only. Set PLAID_ENV=sandbox.");
if (!PLAID_CLIENT_ID || !PLAID_SECRET)
  refuse("Set PLAID_CLIENT_ID and PLAID_SECRET to your Sandbox keys.");

const run = spawnSync(
  "corepack",
  [
    "pnpm",
    "exec",
    "vitest",
    "run",
    "--config",
    "tools/plaid-sandbox.config.ts",
  ],
  { stdio: "inherit" },
);
process.exit(run.status ?? 1);
