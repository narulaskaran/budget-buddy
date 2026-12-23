import { defineConfig } from "@playwright/test";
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
