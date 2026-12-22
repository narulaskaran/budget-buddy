import { expect, test } from "vitest";
import { app } from "./app.ts";
test("health endpoint responds without credentials", async () => {
  const response = await app.request("/healthz");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});
