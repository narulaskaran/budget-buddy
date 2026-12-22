// Made-up backups for the gallery, fixed in time so pictures don't change.
import type { BackupCopy, Backups } from "@/types";

export const sampleBackupsNow = new Date(2026, 2, 10, 14, 0);

const folder = "/backups/budget-buddy.db";
const copy = (
  daysAgo: number,
  kept: BackupCopy["kept"],
  more: Partial<BackupCopy> = {},
): BackupCopy => {
  const at = new Date(2026, 2, 10 - daysAgo, 0, 5 + daysAgo);
  return {
    name: `${at.toISOString().replace(/[:.]/g, "-")}-example.db`,
    at: at.toISOString(),
    sizeBytes: 4_820_000 - daysAgo * 31_000,
    upgrade: kept === "upgrade",
    damaged: false,
    kept,
    ...more,
  };
};

const items = [
  ...[0, 1, 2, 3, 5, 6, 7].map((ago) => copy(ago, "daily")),
  copy(9, "weekly"),
  copy(16, "weekly"),
  copy(23, "weekly"),
  copy(12, "upgrade"),
].sort((a, b) => b.at.localeCompare(a.at));

const normal: Backups = {
  folder,
  items,
  lastAttempt: { ok: true, at: items[0].at, message: null },
  warning: null,
};

export const sampleBackups = {
  normal,
  failed: {
    ...normal,
    items: [
      copy(0, "extra", { damaged: true, sizeBytes: 12_288 }),
      ...items.slice(1),
    ],
    lastAttempt: {
      ok: false,
      at: sampleBackupsNow.toISOString(),
      message: "The disk is full. Free some space, then back up again.",
    },
    warning: "failed",
  },
  empty: {
    folder,
    items: [],
    lastAttempt: null,
    warning: "missing",
  },
} satisfies Record<string, Backups>;
