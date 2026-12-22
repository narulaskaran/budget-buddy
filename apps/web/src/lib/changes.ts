// A change shows at once, goes back with a message if the server refuses, and
// can be undone from its toast or with `undo`, as one step on the server.
import { ApiError } from "@budget-buddy/api-client";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { notify, toasts } from "@/components/ui/toast";
import { api, unwrap } from "./api.ts";

export interface Change {
  /** Said in the toast: "Marked reviewed". */
  title: string;
  /** What it was about: "Corner Cafe, $4.50". */
  detail?: string;
  /** Shows the change in cached data and returns how to take it back. */
  apply: () => () => void;
  /** Makes it on the server. `batch` is null when nothing needed changing. */
  send: () => Promise<{ batch: string | null }>;
}

interface Done {
  order: number;
  revert: () => void;
  apply: () => () => void;
  batch?: string | null;
  toast?: string;
}

export interface ChangesDeps {
  undo: (batchId: string) => Promise<{ skipped: readonly unknown[] }>;
  notify: typeof notify;
  closeToast: (id: string) => void;
}

export interface Changes {
  run: (change: Change) => Promise<void>;
  undo: () => Promise<void>;
  pending: () => boolean;
  subscribe: (listener: () => void) => () => void;
}

const defaultDeps: ChangesDeps = {
  undo: (batchId) => unwrap(api.POST("/api/v1/undo", { body: { batchId } })),
  notify,
  closeToast: (id) => toasts.close(id),
};

/**
 * Serializes changes and undos for one QueryClient: writes reach the server one
 * at a time in the order made, reads are cancelled before optimistic updates,
 * and every query is asked again only once the last waiting write has answered.
 */
export function createChanges(
  client: QueryClient,
  deps: ChangesDeps = defaultDeps,
): Changes {
  const history: Done[] = [];
  const listeners = new Set<() => void>();
  let seq = 0;
  let waiting = 0;
  let tail: Promise<void> = Promise.resolve();

  const tell = () => {
    for (const listener of listeners) listener();
  };
  const hold = () => void client.cancelQueries();
  const forget = (entry: Done) => {
    const at = history.indexOf(entry);
    if (at >= 0) history.splice(at, 1);
    if (entry.toast) deps.closeToast(entry.toast);
    return at >= 0;
  };
  const enqueue = (task: () => Promise<void>) => {
    waiting++;
    tell();
    const next = tail.then(task).finally(() => {
      waiting--;
      tell();
      if (waiting === 0) void client.invalidateQueries();
    });
    tail = next.catch(() => {});
    return next;
  };

  function undo(entry: Done | undefined = history.at(-1)): Promise<void> {
    if (!entry || !forget(entry)) return Promise.resolve();
    hold();
    entry.revert();
    return enqueue(async () => {
      // A change the server refused or that changed nothing saved no batch.
      if (!entry.batch) return;
      try {
        const { skipped } = await deps.undo(entry.batch);
        if (skipped.length) {
          deps.notify(
            "Partly undone",
            undefined,
            "Something changed it again since.",
          );
        } else {
          deps.notify("Undone");
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          deps.notify(
            "Couldn’t undo that",
            undefined,
            "That change is no longer on the server.",
          );
          return;
        }
        const before = history.findIndex((other) => other.order > entry.order);
        history.splice(before < 0 ? history.length : before, 0, {
          ...entry,
          revert: entry.apply(),
          toast: undefined,
        });
        deps.notify(
          "Couldn’t undo that",
          undefined,
          "Nothing changed. Try again.",
        );
      }
    });
  }

  function run(change: Change): Promise<void> {
    hold();
    const entry: Done = {
      order: ++seq,
      apply: change.apply,
      revert: change.apply(),
    };
    history.push(entry);
    entry.toast = deps.notify(
      change.title,
      () => void undo(entry),
      change.detail,
    );
    return enqueue(async () => {
      try {
        const { batch } = await change.send();
        entry.batch = batch;
        if (batch === null) forget(entry);
      } catch (error) {
        entry.batch = null;
        // Already undone by hand: the screen shows the old values.
        if (!forget(entry)) return;
        entry.revert();
        deps.notify(
          "Couldn’t save that change",
          undefined,
          error instanceof Error && error.name === "Error"
            ? `${error.message} It was put back.`
            : "It was put back. Check your connection and try again.",
        );
      }
    });
  }

  return {
    run,
    undo: () => undo(),
    pending: () => waiting > 0,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Kept per QueryClient across screens, so undo still works elsewhere. */
const stores = new WeakMap<QueryClient, Changes>();

function storeFor(client: QueryClient): Changes {
  let store = stores.get(client);
  if (!store) stores.set(client, (store = createChanges(client)));
  return store;
}

export function useChanges() {
  const client = useQueryClient();
  const store = storeFor(client);
  const pending = useSyncExternalStore(store.subscribe, store.pending);
  return {
    run: store.run,
    undo: () => void store.undo(),
    pending,
  };
}
