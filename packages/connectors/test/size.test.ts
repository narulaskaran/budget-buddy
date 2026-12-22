import { expect, it } from "vitest";
import { added, open, pull, signal } from "./helpers.ts";

it("gives 100,000 transactions in under five seconds", async () => {
  const started = performance.now();
  const { connector, token } = await open({ size: 100_000 });
  const { pages } = await pull(connector, token);
  const accounts = await connector.accounts(token, signal);
  const took = performance.now() - started;
  const rows = added(pages);
  expect(rows).toHaveLength(100_000);
  expect(took).toBeLessThan(5000);

  expect(new Set(rows.map((r) => r.providerId)).size).toBe(100_000);
  expect(
    rows.filter((r) => r.merchant === "Corner Coffee").length,
  ).toBeGreaterThan(70_000);
  expect(rows.filter((r) => r.merchant === "Transfer").length % 2).toBe(0);
  const checking = accounts[0]!;
  expect(checking.balanceCents).toBeGreaterThan(0);
  for (const page of pages) expect(page.added.length).toBeLessThanOrEqual(500);
});
