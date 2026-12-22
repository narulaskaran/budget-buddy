// Everything people and agents changed, with a way back. What an Undo could
// not touch is said under the change itself, where it stays readable.
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ApiError, type Activity } from "@budget-buddy/api-client";
import { Tag } from "@/components/tag";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { Panel, Section } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, keys, unwrap } from "@/lib/api";
import { ago } from "@/lib/when";

export interface Left {
  subject: string;
  what: string;
  why: string;
}
type Who = { id: string; name: string };
type Page = { items: Activity[]; nextCursor: string | null; agents: Who[] };
const EVERYONE = "everyone";
const PER_PAGE = 8;
/** Shown before asking for the rest. */
const FEW = 2;
const SHOWN_LEFT = 5;

function Line({ line }: { line: Activity["lines"][number] }) {
  const { subject, what, before, after, transactionId } = line;
  return (
    <li className="wrap-anywhere">
      {transactionId ? (
        <Link
          to="/transactions/$id"
          params={{ id: transactionId }}
          className="text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink"
        >
          {subject}
        </Link>
      ) : (
        <span className="text-ink">{subject}</span>
      )}
      <span className="text-ink-2">
        {" · "}
        {what}
        {(before !== null || after !== null) && ": "}
        {before !== null && after !== null ? (
          <>
            {before} <span aria-hidden="true">→</span>
            <span className="sr-only">to</span>{" "}
            <span className="font-medium text-ink">{after}</span>
          </>
        ) : before !== null ? (
          <s>{before}</s>
        ) : (
          after !== null && (
            <span className="font-medium text-ink">{after}</span>
          )
        )}
      </span>
    </li>
  );
}

function Entry({
  item,
  left,
  busy,
  onUndo,
  onMore,
}: {
  item: Activity;
  left?: Left[];
  busy: boolean;
  onUndo: () => void;
  /** Fetches every line. */
  onMore: () => Promise<Activity["lines"]>;
}) {
  const [all, setAll] = useState<Activity["lines"]>();
  const [loading, setLoading] = useState(false);
  const lines = all ?? item.lines.slice(0, FEW);
  const more = all ? item.count - all.length : item.count - lines.length;
  const button = item.undo ? "Redo" : "Undo";
  return (
    <li className="px-4 py-4 md:px-6" data-slot="activity">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
            <span className="min-w-0 wrap-anywhere">{item.title}</span>
            {item.undone && <Tag>{item.undo ? "Redone" : "Undone"}</Tag>}
          </h3>
          <p className="text-small text-ink-3">
            <span className="wrap-anywhere">{item.agent?.name ?? "You"}</span>
            {" · "}
            {ago(item.at)}
          </p>
        </div>
        {!item.undone && (
          <Button
            size="sm"
            variant="quiet"
            className="-mr-3"
            aria-label={`${button}: ${item.title}`}
            disabled={busy}
            onClick={onUndo}
          >
            {button}
          </Button>
        )}
      </div>
      <ul className="mt-1.5 grid gap-1 text-small">
        {lines.map((line, i) => (
          <Line key={i} line={line} />
        ))}
      </ul>
      {more > 0 &&
        (all ? (
          <p className="mt-1.5 text-small text-ink-3">
            and {more.toLocaleString("en-US")} more
          </p>
        ) : (
          <Button
            size="sm"
            variant="quiet"
            className="mt-1 -ml-3"
            aria-busy={loading}
            disabled={loading}
            onClick={async () => {
              setLoading(true);
              try {
                setAll(await onMore());
              } catch {
                notify("Couldn’t load the rest", undefined, "Try again.");
              } finally {
                setLoading(false);
              }
            }}
          >
            Show {more.toLocaleString("en-US")} more
          </Button>
        ))}
      {left && left.length > 0 && (
        <div
          role="status"
          className="mt-3 rounded-control bg-sunken px-3 py-2.5 text-small"
        >
          <p className="font-medium">Left as it is now</p>
          <ul className="mt-1 grid gap-0.5 text-ink-2">
            {left.slice(0, SHOWN_LEFT).map((l, i) => (
              <li key={i} className="wrap-anywhere">
                {l.subject} · {l.what}: {l.why}
              </li>
            ))}
            {left.length > SHOWN_LEFT && (
              <li>and {left.length - SHOWN_LEFT} more</li>
            )}
          </ul>
        </div>
      )}
    </li>
  );
}

export function ActivityView({
  items,
  left = {},
  busy = false,
  failedToLoad = false,
  hasMore = false,
  loadingMore = false,
  onUndo,
  onLines,
  onMore,
  onRetry,
}: {
  /** Undefined until they arrive. */
  items: Activity[] | undefined;
  /** What an Undo left alone, by change. */
  left?: Record<string, Left[]>;
  busy?: boolean;
  failedToLoad?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onUndo: (item: Activity) => void;
  onLines: (item: Activity) => Promise<Activity["lines"]>;
  onMore: () => void;
  onRetry: () => void;
}) {
  return (
    <Panel>
      {!items ? (
        failedToLoad ? (
          <ErrorState
            headingLevel={3}
            title="Couldn’t load the activity"
            onRetry={onRetry}
          >
            Nothing is lost. Check the server is running and try again.
          </ErrorState>
        ) : (
          <div
            role="status"
            aria-label="Loading activity"
            className="grid gap-3 p-4 md:p-6"
          >
            <Skeleton className="h-5 w-56" />
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-72 max-w-full" />
          </div>
        )
      ) : items.length === 0 ? (
        <EmptyState headingLevel={3} title="Nothing changed yet">
          When you or an agent recategorise, tag or add a rule, it is listed
          here with an Undo.
        </EmptyState>
      ) : (
        <>
          <ul aria-label="Changes" className="divide-y divide-line">
            {items.map((item) => (
              <Entry
                key={item.id}
                item={item}
                left={left[item.id]}
                busy={busy}
                onUndo={() => onUndo(item)}
                onMore={() => onLines(item)}
              />
            ))}
          </ul>
          {hasMore && (
            <div className="border-t border-line p-4 md:px-6">
              <Button size="sm" disabled={loadingMore} onClick={onMore}>
                {loadingMore ? "Loading…" : "Show older"}
              </Button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

export function ActivitySection() {
  const client = useQueryClient();
  // An agent's id, "user", or undefined for everyone.
  const [by, setBy] = useState<string>();
  const [left, setLeft] = useState<Record<string, Left[]>>({});
  const query = useInfiniteQuery({
    queryKey: [...keys.activity, by],
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: Page) => page.nextCursor ?? undefined,
    queryFn: ({ pageParam: cursor, signal }) =>
      unwrap(
        api.GET("/api/v1/activity", {
          signal,
          params: { query: { by, limit: PER_PAGE, cursor } },
        }),
      ),
    placeholderData: keepPreviousData,
  });
  const undo = useMutation({
    mutationFn: ({ id }: Activity) =>
      unwrap(api.POST("/api/v1/undo", { body: { batchId: id } })),
    onSuccess: (result, item) => {
      setLeft((before) => ({ ...before, [item.id]: result.left }));
      if (result.skipped.length)
        notify(
          "Partly undone",
          undefined,
          "What was changed again since is listed below it.",
        );
      else notify(item.undo ? "Redone" : "Undone");
    },
    onError: (error) =>
      notify(
        "Couldn’t undo that",
        undefined,
        error instanceof ApiError ? error.message : "Nothing changed.",
      ),
    // It can reach anything on any screen.
    onSettled: () => client.invalidateQueries(),
  });
  const pages = query.data?.pages;
  const agents = pages?.[0]?.agents ?? [];
  return (
    <Section
      title="Activity"
      aside="Who changed what, and a way back."
      action={
        agents.length > 0 && (
          <div className="w-48">
            <Select
              label="Changes by"
              hideLabel
              value={by ?? EVERYONE}
              onChange={(value) =>
                setBy(value === EVERYONE ? undefined : value)
              }
              options={[
                { value: EVERYONE, label: "Everyone" },
                { value: "user", label: "You" },
                ...agents.map(({ id, name }) => ({ value: id, label: name })),
              ]}
            />
          </div>
        )
      }
    >
      <ActivityView
        items={pages?.flatMap((page) => page.items)}
        left={left}
        busy={undo.isPending}
        failedToLoad={query.isError}
        hasMore={query.hasNextPage}
        loadingMore={query.isFetchingNextPage}
        onUndo={(item) => undo.mutate(item)}
        onLines={async ({ id }) =>
          (
            await unwrap(
              api.GET("/api/v1/activity/{id}", { params: { path: { id } } }),
            )
          ).lines
        }
        onMore={() => void query.fetchNextPage()}
        onRetry={() => void query.refetch()}
      />
    </Section>
  );
}
