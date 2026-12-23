// Connections on the server. Plaid's window runs in the browser; the server
// keeps the slots, the tokens and every decision.
import {
  ApiError,
  type Connections as Data,
  type LinkResult,
} from "@budget-buddy/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { notify } from "@/components/ui/toast";
import { api, unwrap } from "@/lib/api";
import { useDemoSwitch } from "@/lib/demo";
import { openLink } from "@/lib/plaid";
import { Mail } from "./mail";
import { Connections, type ConnectionsProps } from "./view";

const key = ["connections"];
const SECOND = 1000;
/** Waits between tries to hand over a finished sign-in. */
const RETRY_MS = [1000, 3000, 6000];

const why = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : "Check your connection and try again.";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A sign-in Plaid has finished, kept until the server has answered. */
interface Finished {
  sessionId: string;
  result: LinkResult;
  name: string;
}

export default function ConnectionsScreen() {
  const client = useQueryClient();
  const demo = useDemoSwitch();
  const { data, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => unwrap(api.GET("/api/v1/connections", { signal })),
    // Soon while history is arriving, now and then otherwise.
    refetchInterval: ({ state }) =>
      state.data?.banks.some((b) => b.status === "importing" || !b.last)
        ? 5 * SECOND
        : 60 * SECOND,
  });
  const [busy, setBusy] = useState<ConnectionsProps["busy"]>();
  const [codeError, setCodeError] = useState<string>();
  const [finished, setFinished] = useState<Finished>();
  const [duplicate, setDuplicate] = useState<ConnectionsProps["duplicate"]>();

  // A sync that ends elsewhere brings new figures to every screen.
  const synced = data?.banks.map((b) => b.last).join();
  const before = useRef(synced);
  useEffect(() => {
    if (before.current !== undefined && before.current !== synced)
      void client.invalidateQueries({
        predicate: (q) => q.queryKey[0] !== key[0],
      });
    before.current = synced;
  }, [client, synced]);

  // Closing the page now would lose a slot's worth of sign-in.
  useEffect(() => {
    if (!finished) return;
    const hold = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", hold);
    return () => window.removeEventListener("beforeunload", hold);
  }, [finished]);

  const fresh = () => client.invalidateQueries({ queryKey: key });
  /** One thing at a time, with the refusal in the server's words. */
  async function during(
    what: NonNullable<ConnectionsProps["busy"]>,
    failed: string,
    job: () => Promise<unknown>,
  ) {
    setBusy(what);
    try {
      await job();
    } catch (error) {
      notify(failed, undefined, why(error));
    } finally {
      await fresh();
      setBusy(undefined);
    }
  }

  const cancel = (sessionId: string) =>
    unwrap(
      api.DELETE("/api/v1/connections/link/{sessionId}", {
        params: { path: { sessionId } },
      }),
    );

  /** Tells the server, again if it doesn't answer: asking twice is safe. */
  async function complete(done: Finished) {
    setFinished(done);
    for (let attempt = 0; ; attempt++) {
      try {
        const answer = await unwrap(
          api.POST("/api/v1/connections/link/{sessionId}/complete", {
            params: { path: { sessionId: done.sessionId } },
            body: done.result,
          }),
        );
        setFinished(undefined);
        if (answer.status === "duplicate") {
          setFinished(done);
          setDuplicate({
            name: answer.duplicate!.name,
            message: answer.message!,
          });
        } else if (answer.status === "unresolved")
          notify("This bank isn’t finished", undefined, answer.message);
        else
          notify(
            answer.status === "repaired"
              ? `${done.name} is repaired`
              : `Connected ${done.name}`,
            undefined,
            answer.status === "repaired"
              ? "Catching up now."
              : "Its history is on the way.",
          );
        return;
      } catch (error) {
        const final =
          error instanceof ApiError && error.body.error.code !== "internal";
        if (final) {
          setFinished(undefined);
          throw error;
        }
        const wait = RETRY_MS[attempt];
        // `finished` is kept, and the page offers to try again.
        if (wait === undefined) return;
        await pause(wait);
      }
    }
  }

  async function link(
    session: { sessionId: string; linkToken: string },
    name: string,
    repair: boolean,
  ) {
    let end;
    try {
      end = await openLink(session.linkToken);
    } catch {
      await cancel(session.sessionId).catch(() => {});
      notify(
        "Plaid didn’t open",
        undefined,
        "Check your connection, and any blocker that stops cdn.plaid.com.",
      );
      return;
    }
    if (!end.done) {
      await cancel(session.sessionId).catch(() => {});
      if (end.message) notify("Nothing was connected", undefined, end.message);
      return;
    }
    const { institution, accounts } = end.metadata;
    await complete({
      sessionId: session.sessionId,
      name: institution?.name ?? name,
      result: repair
        ? {}
        : {
            publicToken: end.publicToken,
            institutionId: institution?.institution_id ?? null,
            institutionName: institution?.name ?? null,
            accounts: accounts.map(({ name, mask }) => ({ name, mask })),
          },
    });
  }

  const about = (id: string) => ({ params: { path: { connectionId: id } } });
  return (
    <Connections
      status={data ? "ready" : isError ? "failed" : "loading"}
      retry={() => void refetch()}
      data={data as Data | undefined}
      busy={demo.busy ? { what: "end" } : busy}
      duplicate={duplicate}
      unsaved={!!finished && !duplicate && !busy}
      codeError={codeError}
      onUnlock={(code) => {
        setCodeError(undefined);
        setBusy({ what: "code" });
        void unwrap(api.POST("/api/v1/connections/unlock", { body: { code } }))
          .then(
            () => notify("Your key is saved"),
            (error: unknown) => setCodeError(why(error)),
          )
          .then(fresh)
          .finally(() => setBusy(undefined));
      }}
      onLink={(product) =>
        void during({ what: "link" }, "Couldn’t connect a bank", async () =>
          link(
            await unwrap(
              api.POST("/api/v1/connections/link", { body: { product } }),
            ),
            "your bank",
            false,
          ),
        )
      }
      onRepair={(bank) =>
        void during(
          { what: "link", id: bank.id },
          `Couldn’t repair ${bank.name}`,
          async () =>
            link(
              await unwrap(
                api.POST(
                  "/api/v1/connections/{connectionId}/repair",
                  about(bank.id),
                ),
              ),
              bank.name,
              true,
            ),
        )
      }
      onSync={(bank) =>
        void during(
          { what: "sync", id: bank.id },
          `Couldn’t sync ${bank.name}`,
          async () => {
            const { items } = await unwrap(
              api.POST("/api/v1/sync", { body: { connectionId: bank.id } }),
            );
            const trouble = items.find((item) => !item.ok);
            notify(
              trouble ? `Couldn’t sync ${bank.name}` : `Synced ${bank.name}`,
              undefined,
              trouble?.error,
            );
            await client.invalidateQueries();
          },
        )
      }
      onDisconnect={(bank) =>
        void during(
          { what: "end", id: bank.id },
          `Couldn’t disconnect ${bank.name}`,
          async () => {
            await unwrap(
              api.POST(
                "/api/v1/connections/{connectionId}/disconnect",
                about(bank.id),
              ),
            );
            notify(
              `Disconnected ${bank.name}`,
              undefined,
              "Your history stays.",
            );
          },
        )
      }
      onRemove={(bank, name) =>
        void during(
          { what: "end", id: bank.id },
          `Couldn’t remove ${bank.name}`,
          async () => {
            const { message } = await unwrap(
              api.POST("/api/v1/connections/{connectionId}/remove", {
                ...about(bank.id),
                body: { name },
              }),
            );
            notify(`Removed ${bank.name}`, undefined, message);
          },
        )
      }
      onDuplicate={(keep) => {
        const done = finished!;
        setDuplicate(undefined);
        if (keep)
          void during({ what: "link" }, "Couldn’t connect it", () =>
            complete({
              ...done,
              result: { ...done.result, confirmDuplicate: true },
            }),
          );
        else {
          setFinished(undefined);
          void during({ what: "end" }, "Couldn’t stop that", () =>
            cancel(done.sessionId),
          );
        }
      }}
      onSaveAgain={() =>
        void during({ what: "link" }, "Couldn’t connect it", () =>
          complete(finished!),
        )
      }
      onStartOver={() =>
        void during({ what: "end" }, "Couldn’t start over", () =>
          cancel(data!.session!.id),
        )
      }
      onLeaveDemo={() => demo.go(false)}
      mail={<Mail />}
    />
  );
}
