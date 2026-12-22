import { ApiError } from "@budget-buddy/api-client";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, test } from "vitest";
import { createChanges, type ChangesDeps } from "./changes.ts";

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A tiny in-memory server with controlled latency, failures and undo batches. */
function makeFakeServer(initial: Record<string, string>) {
  const rows = { ...initial };
  const batches = new Map<string, { id: string; before: string }>();
  const log: string[] = [];
  let seq = 0;
  let reads = 0;

  return {
    rows,
    log,
    get reads() {
      return reads;
    },
    readRow(id: string) {
      reads++;
      return rows[id]!;
    },
    patch(id: string, value: string, gate?: Promise<void>) {
      return async () => {
        log.push(`patch:${id}=${value}`);
        if (gate) await gate;
        const batch = `b${++seq}`;
        batches.set(batch, { id, before: rows[id]! });
        rows[id] = value;
        return { batch };
      };
    },
    undo(
      fail?: (batchId: string) => Error | undefined,
      gate?: () => Promise<void> | undefined,
    ) {
      return async (batchId: string) => {
        log.push(`undo:${batchId}`);
        const wait = gate?.();
        if (wait) await wait;
        const err = fail?.(batchId);
        if (err) throw err;
        const saved = batches.get(batchId);
        if (!saved)
          throw new ApiError(404, {
            error: { code: "not_found", message: "Gone." },
          });
        rows[saved.id] = saved.before;
        return { skipped: [] };
      };
    },
  };
}

function makeDeps(undo: ChangesDeps["undo"]): {
  deps: ChangesDeps;
  toasts: {
    id: string;
    title: string;
    description?: string;
    undo?: () => void;
  }[];
  closed: string[];
} {
  let n = 0;
  const toasts: {
    id: string;
    title: string;
    description?: string;
    undo?: () => void;
  }[] = [];
  const closed: string[] = [];
  return {
    toasts,
    closed,
    deps: {
      undo,
      notify: (title, onUndo, description) => {
        const id = `t${++n}`;
        toasts.push({ id, title, description, undo: onUndo });
        return id;
      },
      closeToast: (id) => {
        closed.push(id);
      },
    },
  };
}

function watch<T>(
  client: QueryClient,
  queryKey: readonly unknown[],
  queryFn: (ctx: { signal: AbortSignal }) => Promise<T>,
) {
  const observer = new QueryObserver<T>(client, {
    queryKey,
    queryFn,
    retry: false,
  });
  const unsub = observer.subscribe(() => {});
  return {
    observer,
    data: () => client.getQueryData<T>(queryKey),
    stop: () => unsub(),
  };
}

describe("changes", () => {
  test("fast same-row edits reach the server in order and refetch once at the end", async () => {
    const client = new QueryClient();
    const server = makeFakeServer({ r1: "start" });
    const { deps } = makeDeps(server.undo());
    const changes = createChanges(client, deps);
    const list = watch(client, ["transactions", "list", {}], async () => ({
      r1: server.readRow("r1"),
    }));
    await list.observer.refetch();
    expect(server.reads).toBe(1);

    const firstGate = deferred();
    const secondGate = deferred();
    const applyRow = (value: string) => () => {
      const prev = client.getQueryData<{ r1: string }>([
        "transactions",
        "list",
        {},
      ])!.r1;
      client.setQueryData(["transactions", "list", {}], { r1: value });
      return () =>
        client.setQueryData(["transactions", "list", {}], { r1: prev });
    };

    const p1 = changes.run({
      title: "First",
      apply: applyRow("first"),
      send: server.patch("r1", "first", firstGate.promise),
    });
    const p2 = changes.run({
      title: "Second",
      apply: applyRow("second"),
      send: server.patch("r1", "second", secondGate.promise),
    });

    // Screen updates at once, writes are pending, and the second waits for the first.
    expect(list.data()).toEqual({ r1: "second" });
    expect(changes.pending()).toBe(true);
    await Promise.resolve();
    expect(server.log).toEqual(["patch:r1=first"]);
    expect(server.reads).toBe(1);

    firstGate.resolve();
    await p1;
    // Still waiting for the second write: no refetch yet.
    expect(changes.pending()).toBe(true);
    expect(server.reads).toBe(1);
    await Promise.resolve();
    expect(server.log).toEqual(["patch:r1=first", "patch:r1=second"]);

    secondGate.resolve();
    await p2;
    // Wait for the single post-settle refetch to finish.
    await new Promise((r) => setTimeout(r, 10));

    expect(changes.pending()).toBe(false);
    expect(server.log).toEqual(["patch:r1=first", "patch:r1=second"]);
    expect(server.rows.r1).toBe("second");
    expect(list.data()).toEqual({ r1: "second" });
    // Exactly one refetch after both writes settled (not one per write).
    expect(server.reads).toBe(2);
    list.stop();
  });

  test("undo before the server answers waits for the change, never refetches in between, and ends equal", async () => {
    const client = new QueryClient();
    const server = makeFakeServer({ r1: "original" });
    const { deps } = makeDeps(server.undo());
    const changes = createChanges(client, deps);
    const list = watch(client, ["transactions", "list", {}], async () => ({
      r1: server.readRow("r1"),
    }));
    await list.observer.refetch();
    expect(server.reads).toBe(1);

    const gate = deferred();
    const applyRow = (value: string) => () => {
      const prev = client.getQueryData<{ r1: string }>([
        "transactions",
        "list",
        {},
      ])!.r1;
      client.setQueryData(["transactions", "list", {}], { r1: value });
      return () =>
        client.setQueryData(["transactions", "list", {}], { r1: prev });
    };

    const runPromise = changes.run({
      title: "Edited",
      apply: applyRow("edited"),
      send: server.patch("r1", "edited", gate.promise),
    });
    expect(list.data()).toEqual({ r1: "edited" });

    // Undo before the server answers the change.
    const undoPromise = changes.undo();
    expect(list.data()).toEqual({ r1: "original" });
    expect(changes.pending()).toBe(true);
    await Promise.resolve();
    expect(server.log).toEqual(["patch:r1=edited"]);

    gate.resolve();
    await runPromise;
    // Still waiting for undo: no refetch yet.
    expect(server.reads).toBe(1);

    await undoPromise;
    await new Promise((r) => setTimeout(r, 10));

    expect(changes.pending()).toBe(false);
    expect(server.log).toEqual(["patch:r1=edited", "undo:b1"]);
    expect(server.rows.r1).toBe("original");
    expect(list.data()).toEqual({ r1: "original" });
    expect(server.reads).toBe(2);
    list.stop();
  });

  test("failed change reverts and refetches so the screen equals the server", async () => {
    const client = new QueryClient();
    const server = makeFakeServer({ r1: "safe" });
    const { deps, toasts } = makeDeps(server.undo());
    const changes = createChanges(client, deps);
    const list = watch(client, ["transactions", "list", {}], async () => ({
      r1: server.readRow("r1"),
    }));
    await list.observer.refetch();

    await changes.run({
      title: "Bad edit",
      apply: () => {
        client.setQueryData(["transactions", "list", {}], { r1: "bad" });
        return () =>
          client.setQueryData(["transactions", "list", {}], { r1: "safe" });
      },
      send: async () => {
        throw new ApiError(400, {
          error: { code: "validation_error", message: "Not allowed." },
        });
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(server.rows.r1).toBe("safe");
    expect(list.data()).toEqual({ r1: "safe" });
    expect(toasts.at(-1)?.title).toBe("Couldn’t save that change");
    expect(toasts.at(-1)?.description).toBe("Not allowed. It was put back.");
    // Nothing left on history to undo.
    await changes.undo();
    expect(server.log).toEqual([]);
    list.stop();
  });

  test("failed undo keeps its place in history on transient error and drops 404 batches", async () => {
    const client = new QueryClient();
    const server = makeFakeServer({ r1: "a", r2: "x" });
    let failMode: "500" | "404" | null = "500";
    const { deps } = makeDeps(
      server.undo((batchId) => {
        if (batchId === "b1" && failMode === "500")
          return new ApiError(500, {
            error: { code: "internal", message: "Try again." },
          });
        if (batchId === "b2" && failMode === "404")
          return new ApiError(404, {
            error: { code: "not_found", message: "Gone." },
          });
        return undefined;
      }),
    );
    const changes = createChanges(client, deps);
    const toasts: { undo?: () => void }[] = [];
    const trackedDeps: ChangesDeps = {
      ...deps,
      notify: (title, onUndo, description) => {
        const id = deps.notify(title, onUndo, description);
        toasts.push({ undo: onUndo });
        return id;
      },
    };
    const tracked = createChanges(client, trackedDeps);
    const list = watch(client, ["transactions", "list", {}], async () => ({
      r1: server.readRow("r1"),
      r2: server.readRow("r2"),
    }));
    await list.observer.refetch();

    const applyField = (key: "r1" | "r2", value: string) => () => {
      const prev = client.getQueryData<Record<string, string>>([
        "transactions",
        "list",
        {},
      ])![key]!;
      client.setQueryData<Record<string, string>>(
        ["transactions", "list", {}],
        (d) => ({ ...d!, [key]: value }),
      );
      return () =>
        client.setQueryData<Record<string, string>>(
          ["transactions", "list", {}],
          (d) => ({ ...d!, [key]: prev }),
        );
    };

    await tracked.run({
      title: "Edit 1",
      apply: applyField("r1", "b"),
      send: server.patch("r1", "b"),
    });
    await tracked.run({
      title: "Edit 2",
      apply: applyField("r2", "y"),
      send: server.patch("r2", "y"),
    });
    // Click Undo on the OLDER toast (b1) while server returns 500.
    toasts[0]!.undo!();
    await new Promise((r) => setTimeout(r, 20));
    expect(server.rows).toEqual({ r1: "b", r2: "y" });
    expect(list.data()).toEqual({ r1: "b", r2: "y" });

    // b1 must keep its earlier place: Undo from top still tries b2 first!
    // Make b2 return 404 so it is dropped, then the next Undo reaches b1.
    failMode = "404";
    await tracked.undo();
    await new Promise((r) => setTimeout(r, 10));
    expect(server.log.at(-1)).toBe("undo:b2");

    // Now b2 was dropped; retrying undo reaches b1 and succeeds.
    failMode = null;
    await tracked.undo();
    await new Promise((r) => setTimeout(r, 10));
    expect(server.log.at(-1)).toBe("undo:b1");
    expect(server.rows.r1).toBe("a");
    expect(list.data()?.r1).toBe("a");

    // Unused instance check: no leakage.
    expect(changes.pending()).toBe(false);
    list.stop();
  });

  test("undo from another screen updates active queries and invalidates unmounted ones", async () => {
    const client = new QueryClient();
    const server = makeFakeServer({ r1: "before" });
    const { deps, toasts } = makeDeps(server.undo());
    const changes = createChanges(client, deps);

    // Screen A (Transactions) mounts, loads, edits, then unmounts.
    const screenA = watch(client, ["transactions", "list", {}], async () => ({
      r1: server.readRow("r1"),
    }));
    await screenA.observer.refetch();
    await changes.run({
      title: "Edited",
      apply: () => {
        client.setQueryData(["transactions", "list", {}], { r1: "after" });
        return () =>
          client.setQueryData(["transactions", "list", {}], { r1: "before" });
      },
      send: server.patch("r1", "after"),
    });
    screenA.stop();

    // Screen B (Budgets) mounts and observes server state.
    const screenB = watch(client, ["budgets"], async () => ({
      summary: server.readRow("r1"),
    }));
    await screenB.observer.refetch();
    expect(screenB.data()).toEqual({ summary: "after" });

    // Click Undo on the toast while on Screen B.
    toasts[0]!.undo!();
    await new Promise((r) => setTimeout(r, 20));

    expect(server.rows.r1).toBe("before");
    expect(screenB.data()).toEqual({ summary: "before" });
    expect(
      client.getQueryState(["transactions", "list", {}])?.isInvalidated,
    ).toBe(true);
    screenB.stop();
  });

  test("a read already on its way is cancelled so stale data cannot overwrite an optimistic change", async () => {
    const client = new QueryClient();
    const server = makeFakeServer({ r1: "old" });
    const { deps } = makeDeps(server.undo());
    const changes = createChanges(client, deps);

    const staleRead = deferred<{ r1: string }>();
    let aborted = false;
    const key = ["review"] as const;
    client.setQueryData(key, { r1: "old" });

    // Start an in-flight read on a non-transactions query key.
    const readPromise = client
      .fetchQuery({
        queryKey: key,
        queryFn: ({ signal }) => {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
          return staleRead.promise;
        },
      })
      .catch(() => {});

    const patchGate = deferred();
    const runPromise = changes.run({
      title: "Update",
      apply: () => {
        client.setQueryData(key, { r1: "new" });
        return () => client.setQueryData(key, { r1: "old" });
      },
      send: server.patch("r1", "new", patchGate.promise),
    });

    // The in-flight read was aborted and stale resolution cannot overwrite cache.
    expect(aborted).toBe(true);
    staleRead.resolve({ r1: "old" });
    await readPromise;
    expect(client.getQueryData(key)).toEqual({ r1: "new" });

    patchGate.resolve();
    await runPromise;
    expect(server.rows.r1).toBe("new");
  });
});
