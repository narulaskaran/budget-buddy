// The backups part of Settings: the last copy, the copies kept, the key and the
// way back. It takes what to show; the container at the end fetches it.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient, readApiError } from "@budget-buddy/api-client";
import {
  BackupWarning,
  backupsQuery,
  latestOf,
  troubleIn,
} from "@/components/backup-warning";
import { AlertIcon, ChevronDownIcon } from "@/components/icons";
import { Tag } from "@/components/tag";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { daysBetween, longDate, relativeDay } from "@/lib/date";
import { clockTime, fileSize, localDate } from "@/lib/when";
import { cn } from "@/lib/utils";
import type { Backups, BackupCopy } from "@/types";

const STRIP = 14;

/** A square for each of the last fourteen days, filled where there's a copy. */
function Fortnight({ items, now }: { items: BackupCopy[]; now: Date }) {
  const today = localDate(now);
  const covered = new Set(
    items
      .filter((copy) => !copy.damaged)
      .map((copy) => daysBetween(localDate(new Date(copy.at)), today)),
  );
  const count = [...covered].filter((ago) => ago >= 0 && ago < STRIP).length;
  return (
    <figure className="m-0">
      <div aria-hidden="true" className="flex gap-1">
        {Array.from({ length: STRIP }, (_, i) => {
          const ago = STRIP - 1 - i;
          return (
            <span
              key={ago}
              data-mark={covered.has(ago) ? "fill" : "track"}
              className={cn(
                "h-7 flex-1 rounded-tag",
                covered.has(ago) ? "bg-good-mark" : "bg-sunken",
                ago === 0 &&
                  "ring-2 ring-accent ring-offset-2 ring-offset-surface",
              )}
            />
          );
        })}
      </div>
      <figcaption className="mt-2 flex flex-wrap justify-between gap-x-4 text-small text-ink-3">
        <span>
          A copy on {count} of the last {STRIP} days
        </span>
        <span>Today</span>
      </figcaption>
    </figure>
  );
}

const groups = [
  { kept: "daily", title: "The last seven days" },
  { kept: "weekly", title: "Earlier weeks" },
  { kept: "upgrade", title: "Before upgrades" },
  { kept: "extra", title: "Also kept" },
] as const;

function Copies({ items, now }: { items: BackupCopy[]; now: Date }) {
  const today = localDate(now);
  return groups.map(({ kept, title }) => {
    const rows = items.filter((copy) => copy.kept === kept);
    if (!rows.length) return null;
    return (
      <div key={kept} className="border-t border-line px-4 py-4 md:px-6">
        <h3 className="text-small font-semibold text-ink-3">{title}</h3>
        <ul className="mt-1 divide-y divide-line">
          {rows.map((copy) => {
            const at = new Date(copy.at);
            const day = localDate(at);
            const ago = daysBetween(day, today);
            return (
              <li
                key={copy.name}
                className="flex min-h-11 items-center gap-3 py-2"
              >
                <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                  <span className="font-medium">
                    {ago === 0
                      ? "Today"
                      : ago === 1
                        ? "Yesterday"
                        : longDate(day)}
                  </span>
                  <span className="tabular text-small text-ink-3">
                    {clockTime(at)}
                  </span>
                </span>
                {copy.damaged && (
                  <Tag tone="over" icon={<AlertIcon width="12" height="12" />}>
                    Damaged
                  </Tag>
                )}
                <span className="tabular shrink-0 text-right text-small text-ink-2">
                  {fileSize(copy.sizeBytes)}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  });
}

function Command({ children }: { children: string }) {
  return (
    <code className="mt-2 block rounded-control bg-sunken px-3 py-2.5 text-small wrap-anywhere whitespace-pre-wrap select-all">
      {children}
    </code>
  );
}

const app = "node apps/server/src/index.ts";

/** What a backup can't do for you: keep the key, and put itself back. */
function KeyAndRestore({ data }: { data: Backups | undefined }) {
  const latest = data && latestOf(data);
  const file = latest
    ? `${data.folder}/${latest.name}`
    : "/backups/budget-buddy.db/FILE.db";
  const steps = [
    { title: "Stop the app.", command: "docker compose stop app" },
    {
      title: latest
        ? "Restore a copy. This is the newest one."
        : "Restore a copy, naming its file.",
      command: `docker compose run --rm app ${app} restore ${file}`,
    },
    { title: "Start it again.", command: "docker compose up -d" },
  ];
  return (
    <Panel className="mt-4 divide-y divide-line">
      <div className="p-4 md:p-6">
        <h3 className="text-heading">The key is not in your backups</h3>
        <p className="mt-1 max-w-[56ch] text-ink-2">
          Without it a restore can’t reach your banks, and linking them again
          uses up connections. Print it in a private terminal and save it in a
          password manager.
        </p>
        <Command>{`docker compose exec app ${app} key`}</Command>
      </div>
      <details className="group">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 font-semibold md:px-6 [&::-webkit-details-marker]:hidden">
          How to restore a backup
          <ChevronDownIcon className="text-ink-3 transition-transform duration-(--dur-base) group-open:rotate-180" />
        </summary>
        <div className="px-4 pb-5 md:px-6">
          <ol className="flex flex-col gap-4">
            {steps.map((step, index) => (
              <li key={step.title} className="flex items-start gap-3">
                <span className="tabular flex size-7 shrink-0 items-center justify-center rounded-full bg-sunken font-display font-semibold text-ink-2">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1 pt-0.5">
                  {step.title}
                  <Command>{step.command}</Command>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-4 max-w-[56ch] text-small text-ink-3">
            The copy is checked first, and the database it replaces is set
            aside, not deleted. If the key file is gone, put your saved key in{" "}
            <code className="font-semibold">SECRET_KEY</code> in{" "}
            <code className="font-semibold">.env</code> before step 2.
          </p>
        </div>
      </details>
    </Panel>
  );
}

function Latest({
  data,
  now,
  running,
  onBackUp,
}: {
  data: Backups;
  now: Date;
  running: boolean;
  onBackUp: () => void;
}) {
  const latest = latestOf(data)!;
  const at = new Date(latest.at);
  return (
    <div className="flex flex-col gap-5 p-4 md:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-small text-ink-3">Last backup</p>
          <p className="my-0.5 text-figure-lg">
            {relativeDay(localDate(at), localDate(now))}
          </p>
          <p className="tabular text-small text-ink-2" aria-live="polite">
            {running
              ? "Copying and checking the database…"
              : `${clockTime(at)} · ${fileSize(latest.sizeBytes)}, checked when saved`}
          </p>
        </div>
        <BackUpButton running={running} onBackUp={onBackUp} />
      </div>
      <Fortnight items={data.items} now={now} />
    </div>
  );
}

function BackUpButton({
  running,
  onBackUp,
}: {
  running: boolean;
  onBackUp: () => void;
}) {
  return (
    <Button
      variant="primary"
      onClick={onBackUp}
      disabled={running}
      aria-busy={running}
      className="shrink-0 sm:min-w-36"
    >
      {running ? "Backing up…" : "Back up now"}
    </Button>
  );
}

function Loading() {
  return (
    <Panel>
      <div
        role="status"
        aria-label="Loading backups"
        className="flex flex-col gap-5 p-4 md:p-6"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-9 w-56" />
            <Skeleton className="h-4 w-36" />
          </div>
          <Skeleton className="h-11 w-full sm:w-36 md:h-10" />
        </div>
        <Skeleton className="h-14 w-full" />
      </div>
    </Panel>
  );
}

export function BackupsView({
  data,
  now,
  running = false,
  failedToLoad = false,
  onBackUp,
  onRetry,
}: {
  /** Undefined until it arrives. */
  data: Backups | undefined;
  now: Date;
  running?: boolean;
  failedToLoad?: boolean;
  onBackUp: () => void;
  onRetry: () => void;
}) {
  const trouble = data ? troubleIn(data) : null;
  return (
    <>
      {/* With no copies at all the empty state already says so. */}
      {trouble && trouble.kind !== "missing" && !running && (
        <BackupWarning trouble={trouble} className="mb-4" />
      )}
      {!data ? (
        failedToLoad ? (
          <Panel>
            <ErrorState
              headingLevel={3}
              title="Couldn’t load your backups"
              onRetry={onRetry}
            >
              The copies are safe where they are. Check the server is running
              and try again.
            </ErrorState>
          </Panel>
        ) : (
          <Loading />
        )
      ) : (
        <Panel className="overflow-hidden">
          {latestOf(data) ? (
            <Latest
              data={data}
              now={now}
              running={running}
              onBackUp={onBackUp}
            />
          ) : (
            <EmptyState
              headingLevel={3}
              title={data.items.length ? "No good backup" : "No backups yet"}
              actions={<BackUpButton running={running} onBackUp={onBackUp} />}
            >
              One is made every day. Make the first now, so there’s something to
              go back to.
            </EmptyState>
          )}
          <Copies items={data.items} now={now} />
        </Panel>
      )}
      <KeyAndRestore data={data} />
    </>
  );
}

export function BackupsSection() {
  const client = useQueryClient();
  const query = useQuery(backupsQuery);
  const backUp = useMutation({
    mutationFn: async () => {
      const { data, error, response } =
        await createClient().POST("/api/v1/backups");
      if (!data)
        throw Error((await readApiError(response, error)).error.message);
      return data;
    },
    onSuccess: (data) => {
      client.setQueryData(backupsQuery.queryKey, data);
      notify("Backed up");
    },
    onError: async (error) => {
      // The server remembers a failed copy; anything else is said here.
      const fresh = await client
        .fetchQuery({ ...backupsQuery, staleTime: 0 })
        .catch(() => undefined);
      if (fresh?.warning !== "failed")
        notify("Couldn’t back up", undefined, error.message);
    },
  });
  if (query.data === null)
    return (
      <Panel>
        <EmptyState headingLevel={3} title="Demo data isn’t backed up">
          It’s made up, and can be made again. Backups start with your own data.
        </EmptyState>
      </Panel>
    );
  return (
    <BackupsView
      data={query.data}
      now={new Date()}
      running={backUp.isPending}
      failedToLoad={query.isError}
      onBackUp={() => backUp.mutate()}
      onRetry={() => void query.refetch()}
    />
  );
}
