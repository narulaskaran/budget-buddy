import { defineConfig } from "vitest/config";
// Only the live file, which the normal test pattern does not match.
export default defineConfig({
  test: {
    include: ["packages/connectors/test/sandbox.live.ts"],
    allowOnly: false,
    testTimeout: 300_000,
    hookTimeout: 300_000,
    // Each test has its own login, and most of the time is waiting for Plaid.
    sequence: { concurrent: true },
  },
});
