// A change shows at once, goes back with a message if the server refuses, and
// can be undone from its toast or with `undo`, as one step on the server.
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useMemo } from "react";
import { notify, toasts } from "@/components/ui/toast";
import { api, keys, unwrap } from "./api.ts";

export interface Change {
  /** Said in the toast: "Marked reviewed". */
  title: string;
  /** Shows the change in cached data and returns how to take it back. */
  apply: () => () => void;
  /** Makes it on the server. `batch` is null when nothing needed changing. */
  send: () => Promise<{ batch: string | null }>;
}

interface Done {
  revert: () => void;
  apply: () => () => void;
  batch: Promise<string | null>;
  toast?: string;
}

/** Kept across screens, so undo still works after looking elsewhere. */
const history: Done[] = [];

export function useChanges() {
  const client = useQueryClient();
  return useMemo(() => {
    // A read already on its way would write the old values back.
    const hold = () =>
      Promise.all(
        [keys.transactions, keys.accounts].map((queryKey) =>
          client.cancelQueries({ queryKey }),
        ),
      );
    /**
     * One change can move figures anywhere, so every read is stale after it and
     * those on screen are asked again. Lists wait for their next visit: what
     * they show was already changed in place, and rows mustn't jump away.
     */
    const refresh = () => {
      const inPlace = (key: QueryKey) =>
        keys.lists.every((part, i) => key[i] === part);
      void client.invalidateQueries({ refetchType: "none" });
      void client.refetchQueries({
        type: "active",
        stale: true,
        predicate: (query) => !inPlace(query.queryKey),
      });
    };
    /** Something went wrong: ask the server what is true. */
    const reread = () => void client.invalidateQueries();
    const forget = (entry: Done) => {
      const at = history.indexOf(entry);
      if (at >= 0) history.splice(at, 1);
      if (entry.toast) toasts.close(entry.toast);
      return at >= 0;
    };

    async function undo(entry: Done | undefined = history.at(-1)) {
      if (!entry || !forget(entry)) return;
      await hold();
      entry.revert();
      try {
        // A change the server refused saved nothing, so there is nothing to ask.
        const batchId = await entry.batch.catch(() => null);
        if (batchId === null) return;
        const { skipped } = await unwrap(
          api.POST("/api/v1/undo", { body: { batchId } }),
        );
        if (skipped.length) {
          notify(
            "Partly undone",
            undefined,
            "Something changed it again since.",
          );
          reread();
        } else {
          notify("Undone");
          refresh();
        }
      } catch {
        history.push({ ...entry, toast: undefined });
        entry.apply();
        notify("Couldn’t undo that", undefined, "Nothing changed. Try again.");
        reread();
      }
    }

    async function run(change: Change) {
      await hold();
      const entry: Done = {
        apply: change.apply,
        revert: change.apply(),
        batch: change.send().then((result) => result.batch),
      };
      history.push(entry);
      entry.toast = notify(change.title, () => void undo(entry));
      try {
        if ((await entry.batch) === null) forget(entry);
        else refresh();
      } catch (error) {
        // Already undone by hand: the screen shows the old values.
        if (!forget(entry)) return;
        entry.revert();
        notify(
          "Couldn’t save that change",
          undefined,
          error instanceof Error && error.name === "Error"
            ? `${error.message} It was put back.`
            : "It was put back. Check your connection and try again.",
        );
        reread();
      }
    }

    return { run, undo: () => void undo() };
  }, [client]);
}
