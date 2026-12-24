import { setFlagsFromString } from "node:v8";
import { defineConfig } from "@playwright/test";
// Node 24 can free WebAssembly code twice and abort when a worker thread ends
// (nodejs/node#66366). Each test process reads this file first. Remove it, and
// its twin in vitest.config.ts, once Node has the fix.
setFlagsFromString("--no-wasm-code-gc");
export default defineConfig({
  testDir: "e2e",
  forbidOnly: true,
  fullyParallel: true,
  workers: 4,
  globalSetup: "./tools/playwright-setup.ts",
  reporter: [
    ["list"],
    ["./e2e/require-run.ts"],
    // The checks workflow uploads this report when a test fails.
    ...(process.env.CI ? [["html", { open: "never" }] as const] : []),
  ],
  use: { screenshot: "only-on-failure" },
});
