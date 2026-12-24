import { resolve } from "node:path";
import { configDefaults, defineConfig } from "vitest/config";
// These time the database on many rows. Tests running beside them would be
// timed too, so they run last, one file at a time.
const timed = ["packages/db/test/{*-speed,after-sync,recurring}.test.ts"];
const resolved = {
  alias: { "@": resolve(import.meta.dirname, "apps/web/src") },
};
const shared = {
  allowOnly: false,
  // Several agents share the machine; a busy one is slow, not broken.
  testTimeout: 30_000,
  hookTimeout: 30_000,
  // Works around a crash in Node 24; see playwright.config.ts.
  execArgv: ["--no-wasm-code-gc"],
};
export default defineConfig({
  resolve: resolved,
  test: {
    ...shared,
    maxWorkers: 4,
    globalSetup: ["./tools/vitest-setup.ts"],
    projects: [
      {
        resolve: resolved,
        test: {
          ...shared,
          name: "tests",
          include: ["{apps,packages}/**/*.{test,spec}.?(c|m)[jt]s?(x)"],
          exclude: [...configDefaults.exclude, ...timed],
          maxWorkers: 4,
          sequence: { groupOrder: 0 },
        },
      },
      {
        resolve: resolved,
        test: {
          ...shared,
          name: "timed",
          include: timed,
          maxWorkers: 1,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
