// What the routes and the bank-linking code may do with backups. The store
// holds the key, so only this narrow view of it travels further.
import type { BackupOverview } from "@budget-buddy/db/backups";

export type BackupService = {
  overview: () => BackupOverview;
  backUpNow: () => void;
};

export function backupService(store: {
  backups: () => BackupOverview;
  backup: () => unknown;
}): BackupService {
  return {
    overview: () => store.backups(),
    backUpNow: () => void store.backup(),
  };
}

/**
 * Call once a new bank connection is committed. It never throws: the link has
 * already happened, and a failed backup shows in Settings and on Overview.
 */
export function backUpAfterLink(
  backups: BackupService,
  log: (line: string) => void = console.error,
) {
  try {
    backups.backUpNow();
    return true;
  } catch {
    log(
      "Backup after linking a bank failed: " +
        (backups.overview().lastAttempt?.message ?? "unknown reason"),
    );
    return false;
  }
}
