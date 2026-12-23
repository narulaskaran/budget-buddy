// The user's Gmail, asked only for Venmo's emails: what connects it, how it is
// doing, and the way out.
import { ApiError, type Mail as Data } from "@budget-buddy/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Tag } from "@/components/tag";
import { Button, buttonClass } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { TextField } from "@/components/ui/field";
import { Panel, Section } from "@/components/ui/panel";
import { notify } from "@/components/ui/toast";
import { api, unwrap } from "@/lib/api";
import { ago } from "@/lib/when";
import { meta, row, stack } from "../shared";

const key = ["mail"];
const SECOND = 1000;
const outside = "font-medium underline underline-offset-4";

const why = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : "Check your connection and try again.";

/** Google's client file, as downloaded. */
function readClient(text: string) {
  try {
    const { installed } = JSON.parse(text) as {
      installed?: { client_id?: unknown; client_secret?: unknown };
    };
    const { client_id: clientId, client_secret: clientSecret } =
      installed ?? {};
    if (typeof clientId === "string" && typeof clientSecret === "string")
      return { clientId, clientSecret };
  } catch {
    // Said below, like any other wrong file.
  }
  return null;
}

/** Google's page opens beside this one, and its answer is pasted back here. */
function SignIn({ again, onDone }: { again: boolean; onDone: () => void }) {
  const client = useQueryClient();
  const [url, setUrl] = useState<string>();
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function during(job: () => Promise<void>) {
    setError(undefined);
    setBusy(true);
    try {
      await job();
    } catch (problem) {
      setError(why(problem));
    } finally {
      setBusy(false);
    }
  }
  const begin = (body: { clientId?: string; clientSecret?: string }) =>
    during(async () => {
      const answer = await unwrap(api.POST("/api/v1/mail/sign-in", { body }));
      setUrl(answer.url);
    });

  if (!url)
    return (
      <div className={stack}>
        <p>
          Budget Buddy reads your email with your own Google client, so nobody
          else is in between. Google’s permission covers reading your whole
          mailbox, but Budget Buddy only searches for and opens emails from
          Venmo.
        </p>
        {again && (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void begin({})}
          >
            Sign in with the same client
          </Button>
        )}
        <p className={meta}>
          In{" "}
          <a
            href="https://console.cloud.google.com/auth/clients"
            target="_blank"
            rel="noreferrer"
            className={outside}
          >
            Google Cloud
          </a>
          , turn on the Gmail API, create a client of the type Desktop app, and
          download its file. Under Audience, publish the app: while it is in
          testing, Google signs you out every week.
        </p>
        <label className="grid gap-1">
          <span className="text-small font-medium text-ink-2">
            Client file from Google
          </span>
          <input
            type="file"
            accept="application/json,.json"
            disabled={busy}
            className="w-full min-w-0 text-small file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-control file:border file:border-solid file:border-control file:bg-surface file:px-4 file:font-medium file:text-ink md:file:min-h-10"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              void file.text().then((text) => {
                const found = readClient(text);
                if (found) void begin(found);
                else
                  setError(
                    "That isn’t a client file for a Desktop app. Its name starts with client_secret.",
                  );
              });
            }}
          />
        </label>
        {error && (
          <p role="alert" className="text-small text-over">
            {error}
          </p>
        )}
      </div>
    );
  return (
    <form
      className={stack}
      onSubmit={(event) => {
        event.preventDefault();
        void during(async () => {
          const data = await unwrap(
            api.POST("/api/v1/mail/sign-in/finish", { body: { address } }),
          );
          client.setQueryData(key, data);
          notify(
            "Gmail connected",
            undefined,
            "Reading your Venmo emails now.",
          );
          onDone();
        });
      }}
    >
      <p>
        Sign in and allow reading. Google may warn that it hasn’t verified the
        app. It is your own: choose Advanced, then continue.
      </p>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className={buttonClass({ variant: "primary" })}
      >
        Open Google’s sign-in
      </a>
      <p>
        You end on a page that can’t be opened. That is expected. Copy the whole
        address of that page and paste it here.
      </p>
      <TextField
        label="Address of that page"
        autoComplete="off"
        spellCheck={false}
        placeholder="http://localhost/?state=…"
        value={address}
        error={error}
        onChange={(e) => setAddress(e.target.value)}
      />
      <Button type="submit" disabled={busy || !address.trim()}>
        {busy ? "Connecting…" : "Finish"}
      </Button>
    </form>
  );
}

function stateOf({ checking, mailbox }: Data) {
  if (mailbox!.signInAgain) return ["over", "Sign in again"] as const;
  if (checking) return ["neutral", "Reading"] as const;
  if (mailbox!.error) return ["over", "Couldn’t read"] as const;
  return ["good", "Up to date"] as const;
}

export function Mail() {
  const client = useQueryClient();
  const { data } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => unwrap(api.GET("/api/v1/mail", { signal })),
    refetchInterval: ({ state }) => (state.data?.checking ? 2 : 60) * SECOND,
  });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Emails read just now have named transactions on every other screen.
  const checked = data?.mailbox?.checkedAt;
  const before = useRef(checked);
  useEffect(() => {
    if (before.current !== checked && checked)
      void client.invalidateQueries({
        predicate: (q) => q.queryKey[0] !== key[0],
      });
    before.current = checked;
  }, [client, checked]);

  if (!data?.available) return null;
  const { mailbox } = data;
  async function during(failed: string, job: () => Promise<void>) {
    setBusy(true);
    try {
      await job();
    } catch (error) {
      notify(failed, undefined, why(error));
    } finally {
      await client.invalidateQueries({ queryKey: key });
      setBusy(false);
    }
  }
  const [tone, state] = mailbox ? stateOf(data) : [];
  return (
    <Section title="Venmo emails">
      <Panel className="p-4 md:p-6">
        {!mailbox ? (
          <div className={stack}>
            <p>
              Your bank only says “Venmo”. Venmo’s emails say who each payment
              was with and what it was for. Budget Buddy can read those from
              your Gmail. It opens no other email.
            </p>
            <Button
              className="justify-self-start"
              onClick={() => setOpen(true)}
            >
              Connect Gmail
            </Button>
          </div>
        ) : (
          <div className="grid gap-3" data-slot="mailbox">
            <div className={row}>
              <h3 className="min-w-0 text-heading break-words">
                {mailbox.address}
              </h3>
              <Tag tone={tone!}>{state}</Tag>
            </div>
            {mailbox.error && <p className="text-small">{mailbox.error}</p>}
            {mailbox.unsigned > 0 && (
              <p className="text-small">
                {mailbox.unsigned === 1
                  ? "1 email said it was from Venmo but wasn’t signed by it. It was"
                  : `${mailbox.unsigned} emails said they were from Venmo but weren’t signed by it. They were`}{" "}
                left out.
              </p>
            )}
            <div className={row}>
              <span className={meta}>
                {mailbox.checkedAt
                  ? `Last looked ${ago(mailbox.checkedAt)}`
                  : "Not read yet"}
              </span>
              <div className="flex gap-1">
                <Button
                  variant="quiet"
                  size="sm"
                  aria-label="Disconnect Gmail"
                  disabled={busy}
                  onClick={() =>
                    void during("Couldn’t disconnect Gmail", async () => {
                      const { message } = await unwrap(
                        api.POST("/api/v1/mail/disconnect"),
                      );
                      notify("Gmail disconnected", undefined, message);
                    })
                  }
                >
                  Disconnect
                </Button>
                {mailbox.signInAgain ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setOpen(true)}
                  >
                    Sign in again
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={busy || data.checking}
                    onClick={() =>
                      void during("Couldn’t read your email", async () => {
                        client.setQueryData(
                          key,
                          await unwrap(api.POST("/api/v1/mail/check")),
                        );
                      })
                    }
                  >
                    Check now
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </Panel>
      <Drawer title="Connect Gmail" open={open} onOpenChange={setOpen}>
        {open && <SignIn again={!!mailbox} onDone={() => setOpen(false)} />}
      </Drawer>
    </Section>
  );
}
