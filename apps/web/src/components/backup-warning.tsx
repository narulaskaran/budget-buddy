// The one thing about backups that Overview has to say: they've stopped.
import { queryOptions, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { createClient } from "@budget-buddy/api-client";
import { AlertIcon } from "@/components/icons";
import { buttonClass } from "@/components/ui/button";
import { fullDate } from "@/lib/date";
import { localDate } from "@/lib/when";
import { cn } from "@/lib/utils";
import type { Backups } from "@/types";

export const backupsQuery = queryOptions({
  queryKey: ["backups"],
  /** Null on demo data, which has no backups. */
  queryFn: async (): Promise<Backups | null> => {
    const { data, response } = await createClient().GET("/api/v1/backups");
    if (response.status === 404) return null;
    if (!data) throw Error("Couldn’t load the backups");
    return data;
  },
});

export type BackupTrouble = {
  kind: NonNullable<Backups["warning"]>;
  /** The newest good copy, when there is one. */
  latestAt: string | null;
  message: string | null;
};

/** The last backup: the newest copy that isn't damaged. */
export const latestOf = (backups: Backups) =>
  backups.items.find((copy) => !copy.damaged);

export function troubleIn(backups: Backups): BackupTrouble | null {
  if (!backups.warning) return null;
  return {
    kind: backups.warning,
    latestAt: latestOf(backups)?.at ?? null,
    message: backups.lastAttempt?.message ?? null,
  };
}

/** Null while all is well, and while nothing is known yet. */
export function useBackupWarning() {
  const { data } = useQuery(backupsQuery);
  return data ? troubleIn(data) : null;
}

const titles = {
  failed: "The last backup failed",
  old: "Backups have fallen behind",
  missing: "There’s no backup yet",
};

export function BackupWarning({
  trouble,
  linkToSettings = false,
  className,
}: {
  trouble: BackupTrouble;
  linkToSettings?: boolean;
  className?: string;
}) {
  const since = trouble.latestAt
    ? `The newest good copy is from ${fullDate(localDate(new Date(trouble.latestAt)))}.`
    : "Nothing could be restored if this disk failed today.";
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-3 rounded-control px-4 py-3",
        trouble.kind === "failed" ? "bg-over-wash" : "bg-warn-wash",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
        <AlertIcon
          className={cn(
            "mt-0.5",
            trouble.kind === "failed" ? "text-over" : "text-warn",
          )}
        />
        <div className="min-w-0">
          <p className="font-semibold">{titles[trouble.kind]}</p>
          <p className="text-small text-ink-2">
            {trouble.kind === "failed" && trouble.message
              ? `${trouble.message} `
              : ""}
            {since}
          </p>
        </div>
      </div>
      {linkToSettings && (
        <Link to="/settings" className={buttonClass({ size: "sm" })}>
          See backups
        </Link>
      )}
    </div>
  );
}
