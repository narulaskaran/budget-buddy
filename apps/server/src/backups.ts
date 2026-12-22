// What the routes and the bank-linking code may do with backups. The store
// holds the key, so only this narrow view of it travels further.
import type { BackupOverview } from "@budget-buddy/db/backups";

export type BackupService = {
  overview: () => BackupOverview;
  backUpNow: () => Promise<void>;
};

export function backupService(store: {
  backups: () => BackupOverview;
  backup: () => Promise<unknown>;
}): BackupService {
  return {
    overview: () => store.backups(),
    backUpNow: async () => void (await store.backup()),
  };
}

/**
 * Call once a new bank connection is committed. It never rejects: the link has
 * already happened, and a failed backup shows in Settings and on Overview.
 */
export async function backUpAfterLink(
  backups: BackupService,
  log: (line: string) => void = console.error,
) {
  try {
    await backups.backUpNow();
    return true;
  } catch {
    log(
      "Backup after linking a bank failed: " +
        (backups.overview().lastAttempt?.message ?? "unknown reason"),
    );
    return false;
  }
}
