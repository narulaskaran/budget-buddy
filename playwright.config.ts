import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e",
  forbidOnly: true,
  use: { screenshot: "on" },
});
