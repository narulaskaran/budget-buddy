// The alerts part of Settings: the one address told when something goes wrong,
// whether messages get through, and the secret that signs them.
import { ApiError, type Webhook as Data } from "@budget-buddy/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Tag } from "@/components/tag";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { Panel, Section } from "@/components/ui/panel";
import { notify } from "@/components/ui/toast";
import { api, unwrap } from "@/lib/api";
import { copyText } from "@/lib/copy";
import { ago } from "@/lib/when";

const key = ["webhook"];

const why = (error: unknown) =>
  error instanceof ApiError
    ? (error.body.error.fields?.url ?? error.message)
    : "Check your connection and try again.";

function ConnectForm({
  busy,
  problem,
  onConnect,
}: {
  busy: boolean;
  problem?: string;
  onConnect: (url: string) => void;
}) {
  const [url, setUrl] = useState("");
  return (
    <form
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (url.trim() && !busy) onConnect(url.trim());
      }}
    >
      <TextField
        label="Address"
        hint="Messages go here with amounts and merchant names in them. Use https:// unless it is on your own network."
        placeholder="https://example.com/webhooks/budget-buddy"
        value={url}
        maxLength={2000}
        autoComplete="off"
        spellCheck={false}
        autoFocus
        error={problem}
        onChange={(event) => setUrl(event.target.value)}
      />
      <Button
        type="submit"
        variant="primary"
        disabled={!url.trim() || busy}
        className="sm:justify-self-end"
      >
        {busy ? "Saving…" : "Save webhook"}
      </Button>
    </form>
  );
}

function Secret({ secret, onDone }: { secret: string; onDone: () => void }) {
  return (
    <div className="grid gap-4">
      <p className="text-ink-2">
        Every message is signed with this secret. Give it to whatever receives
        them, so it can tell they are from here. It is shown only once.
      </p>
      <pre
        data-slot="webhook-secret"
        className="rounded-control bg-sunken px-3 py-2.5 text-small wrap-anywhere whitespace-pre-wrap select-all"
      >
        {secret}
      </pre>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button onClick={onDone}>Done</Button>
        <Button
          variant="primary"
          onClick={async () =>
            (await copyText(secret))
              ? notify("Secret copied")
              : notify("Couldn’t copy", undefined, "Select the text instead.")
          }
        >
          Copy
        </Button>
      </div>
    </div>
  );
}

export function WebhookView({
  webhook,
  busy = false,
  onAdd,
  onTest,
  onRemove,
}: {
  webhook: Data["webhook"];
  busy?: boolean;
  onAdd: () => void;
  onTest: () => void;
  onRemove: () => void;
}) {
  if (!webhook)
    return (
      <Panel className="grid gap-4 p-4 md:p-6">
        <p>
          Budget Buddy can send a message to a webhook when a charge you
          scheduled never arrives, or when a bank has been out of reach for a
          day.
        </p>
        <Button className="justify-self-start" onClick={onAdd}>
          Add a webhook
        </Button>
      </Panel>
    );
  return (
    <Panel className="grid gap-3 p-4 md:p-6" data-slot="webhook">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 font-medium wrap-anywhere">{webhook.address}</p>
        <Tag tone={webhook.error ? "over" : "good"}>
          {webhook.error ? "Not getting through" : "On"}
        </Tag>
      </div>
      {webhook.error && (
        <p className="text-small">
          {webhook.error}{" "}
          {webhook.waiting === 1
            ? "1 message is waiting and will be tried again."
            : `${webhook.waiting} messages are waiting and will be tried again.`}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-small text-ink-3">
          {webhook.lastSentAt
            ? `Last message ${ago(webhook.lastSentAt)}`
            : "No message sent yet"}
        </span>
        <div className="flex gap-1">
          <ConfirmDialog
            trigger={
              <Button
                size="sm"
                variant="quiet"
                aria-label="Remove webhook"
                disabled={busy}
              >
                Remove
              </Button>
            }
            title="Remove this webhook?"
            description="Nothing is sent any more. Alerts still show in the app."
            confirmLabel="Remove"
            onConfirm={onRemove}
          />
          <Button size="sm" disabled={busy} onClick={onTest}>
            Send a test
          </Button>
        </div>
      </div>
    </Panel>
  );
}

export function WebhookSection() {
  const client = useQueryClient();
  const { data } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => unwrap(api.GET("/api/v1/webhook", { signal })),
    refetchInterval: 60_000,
  });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [secret, setSecret] = useState<string>();
  if (!data?.available) return null;

  async function during(
    job: () => Promise<void>,
    failed: (reason: string) => void,
  ) {
    setBusy(true);
    try {
      await job();
    } catch (error) {
      failed(why(error));
    } finally {
      await client.invalidateQueries({ queryKey: key });
      setBusy(false);
    }
  }
  const show = (next: boolean) => {
    setOpen(next);
    setProblem(undefined);
    setSecret(undefined);
  };
  return (
    <Section title="Alerts" aside="Hear about trouble without looking.">
      <WebhookView
        webhook={data.webhook}
        busy={busy}
        onAdd={() => show(true)}
        onTest={() =>
          void during(
            async () => {
              const { ok, error } = await unwrap(
                api.POST("/api/v1/webhook/test"),
              );
              if (ok) notify("Test sent", undefined, "It was accepted.");
              else notify("The test didn’t get through", undefined, error!);
            },
            (reason) => notify("Couldn’t send a test", undefined, reason),
          )
        }
        onRemove={() =>
          void during(
            async () => {
              await unwrap(api.DELETE("/api/v1/webhook"));
              notify("Webhook removed");
            },
            (reason) => notify("Couldn’t remove it", undefined, reason),
          )
        }
      />
      <Dialog
        open={open}
        onOpenChange={show}
        title={secret ? "Signing secret" : "Add a webhook"}
      >
        {secret ? (
          <Secret secret={secret} onDone={() => show(false)} />
        ) : (
          <ConnectForm
            busy={busy}
            problem={problem}
            onConnect={(url) =>
              void during(async () => {
                setProblem(undefined);
                const made = await unwrap(
                  api.PUT("/api/v1/webhook", { body: { url } }),
                );
                setSecret(made.secret);
              }, setProblem)
            }
          />
        )}
      </Dialog>
    </Section>
  );
}
