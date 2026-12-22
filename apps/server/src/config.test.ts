import { expect, test } from "vitest";
import { config, daily } from "./config.ts";

test("invalid startup configuration fails with the field name", () => {
  for (const [name, value] of Object.entries({
    PORT: "0",
    TZ: "invalid",
    BIND_ADDRESS: "::",
    ALLOWED_HOSTS: "*.",
    PLAID_ENV: "live",
    PLAID_CLIENT_ID: "fake",
    SECRET_KEY: "fake",
    APP_ORIGIN: "https://budget.test/path",
  }))
    expect(() => config({ [name]: value })).toThrow(name);
  expect(() => config({ ALLOWED_HOSTS: "127.0.0.1" })).toThrow("ALLOWED_HOSTS");
  expect(() =>
    config({ APP_ORIGIN: "https://budget.test", ALLOWED_HOSTS: "" }),
  ).toThrow("APP_ORIGIN");
  expect(
    config({
      APP_ORIGIN: "https://budget.test",
      ALLOWED_HOSTS: "budget.test",
    }).appOrigin,
  ).toBe("https://budget.test");
  expect(config({}).port).toBe(8420);
});
test("backup on start and on each new local day", async () => {
  let count = 0;
  const save = daily(() => count++);
  for (const hour of [0, 1, 23, 24, 25]) await save(new Date(2026, 0, 1, hour));
  expect(count).toBe(2);
});
test("failed daily backup retries the same day", async () => {
  let attempts = 0;
  const run = daily(() => {
    if (++attempts === 1) throw Error("disk full");
  });
  await run();
  await run();
  await run();
  expect(attempts).toBe(2);
});
