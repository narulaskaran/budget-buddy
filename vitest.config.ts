import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["{apps,packages}/**/*.{test,spec}.?(c|m)[jt]s?(x)"],
    allowOnly: false,
    // Several agents share the machine; a busy one is slow, not broken.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    maxWorkers: 4,
    globalSetup: ["./tools/vitest-setup.ts"],
  },
});
