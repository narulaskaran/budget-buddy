import { chmodSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { start } from "@budget-buddy/db/storage";
import { backUpAfterLink, backupService } from "./backups.ts";
import { headers, withApp } from "./test-app.ts";

const origin = headers({ origin: "http://localhost" });

test("lists backups and makes one on demand, showing only the backup folder", async () => {
  const t = withApp();
  try {
    const get = () => t.app.request("/api/v1/backups", { headers: headers() });
    const empty = await (await get()).json();
    expect(empty).toMatchObject({
      items: [],
      lastAttempt: null,
      warning: "missing",
    });
    const made = await t.app.request("/api/v1/backups", {
      method: "POST",
      headers: origin,
    });
    expect(made.status).toBe(200);
    const body = await (await get()).text();
    const list = JSON.parse(body);
    expect(list.items).toHaveLength(1);
    expect(list.warning).toBeNull();
    expect(list.items[0].sizeBytes).toBeGreaterThan(0);
    expect(list.folder).toBe(join(t.dir, "backups", "example.db"));
    // No path but the backup folder, and no key.
    const rest = body.replaceAll(list.folder, "");
    expect(rest).not.toContain(t.dir);
    expect(rest).not.toContain(t.key.toString("base64"));
    expect(
      (await t.app.request("/api/v1/backups", { method: "POST" })).status,
    ).toBe(403);
  } finally {
    t.close();
  }
});

test("a failed backup is a plain error and shows in the list", async () => {
  const t = withApp();
  const folder = join(t.dir, "backups");
  try {
    await t.app.request("/api/v1/backups", {
      method: "POST",
      headers: origin,
    });
    chmodSync(join(folder, "example.db"), 0o500);
    const failed = await t.app.request("/api/v1/backups", {
      method: "POST",
      headers: origin,
    });
    expect(failed.status).toBe(500);
    const text = await failed.text();
    expect(JSON.parse(text).error).toEqual({
      code: "backup_failed",
      message: expect.stringMatching(/can't be written/),
    });
    expect(text).not.toContain(t.dir);
    const list = await (
      await t.app.request("/api/v1/backups", { headers: headers() })
    ).json();
    expect(list.warning).toBe("failed");
    expect(list.items).toHaveLength(1);
  } finally {
    chmodSync(join(folder, "example.db"), 0o700);
    t.close();
  }
});

test("without a store the routes say so", async () => {
  const t = withApp({ backups: undefined });
  try {
    const response = await t.app.request("/api/v1/backups", {
      headers: headers(),
    });
    expect(response.status).toBe(404);
  } finally {
    t.close();
  }
});

test("backing up after a link reports failure without rejecting", async () => {
  const t = withApp();
  const folder = join(t.dir, "linked");
  const store = start({
    file: join(folder, "example.db"),
    backups: join(folder, "backups"),
  });
  const service = backupService(store);
  const logs: string[] = [];
  try {
    expect(await backUpAfterLink(service, (line) => logs.push(line))).toBe(
      true,
    );
    expect(service.overview().items).toHaveLength(1);
    chmodSync(service.overview().folder, 0o500);
    expect(await backUpAfterLink(service, (line) => logs.push(line))).toBe(
      false,
    );
    expect(logs).toEqual([expect.stringMatching(/can't be written/)]);
  } finally {
    chmodSync(service.overview().folder, 0o700);
    store.close();
    t.close();
  }
});
