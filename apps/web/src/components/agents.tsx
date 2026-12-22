// The agents part of Settings: who may connect, what each may do, and the
// words to paste. A token is on screen once, right after it is made.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { ApiError, type Agent } from "@budget-buddy/api-client";
import { CheckIcon } from "@/components/icons";
import { Tag } from "@/components/tag";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { setupFor, type AgentApp } from "@/lib/agent-setup";
import { api, keys, unwrap } from "@/lib/api";
import { copyText } from "@/lib/copy";
import { ago } from "@/lib/when";

type Scope = Agent["scope"];
const SCOPES: { value: Scope; label: string; short: string; hint: string }[] = [
  {
    value: "read",
    label: "Read",
    short: "Reads",
    hint: "Answers questions about your money. Changes nothing.",
  },
  {
    value: "suggest",
    label: "Read and suggest",
    short: "Suggests",
    hint: "Also suggests categories, which wait in To Review for you.",
  },
  {
    value: "write",
    label: "Read and change",
    short: "Changes",
    hint: "Also categorises, tags and adds rules. You can undo it all.",
  },
];

const APPS: { value: AgentApp; label: string }[] = [
  { value: "claude", label: "Claude" },
  { value: "codex", label: "Codex" },
  { value: "cursor", label: "Cursor" },
  { value: "other", label: "Other" },
];

export interface NewAgent {
  name: string;
  scope: Scope;
}

function AddForm({
  busy,
  problem,
  onAdd,
}: {
  busy: boolean;
  problem?: string;
  onAdd: (agent: NewAgent) => void;
}) {
  const [name, setName] = useState("");
  const [scope, setScope] = useState<Scope>("read");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && !busy) onAdd({ name: name.trim(), scope });
  };
  return (
    <form className="grid gap-5" onSubmit={submit}>
      <TextField
        label="Name"
        hint="What you call this agent. Its changes are signed with it."
        placeholder="Claude on my laptop"
        value={name}
        maxLength={40}
        autoComplete="off"
        autoFocus
        error={problem}
        onChange={(event) => setName(event.target.value)}
      />
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-small font-medium text-ink-2">
          What it may do
        </legend>
        {SCOPES.map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer items-start gap-3 rounded-control border border-line p-3 transition-colors duration-(--dur-fast) has-checked:border-accent-ink has-checked:bg-accent-wash has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-ink"
          >
            <input
              type="radio"
              name="scope"
              value={option.value}
              checked={scope === option.value}
              onChange={() => setScope(option.value)}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-control bg-surface text-on-accent peer-checked:border-accent-ink peer-checked:bg-accent [&>svg]:opacity-0 peer-checked:[&>svg]:opacity-100"
            >
              <CheckIcon className="size-3.5" strokeWidth="2.8" />
            </span>
            <span>
              <span className="block font-medium">{option.label}</span>
              <span className="block text-small text-ink-2">{option.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <Button
        type="submit"
        variant="primary"
        disabled={!name.trim() || busy}
        aria-busy={busy}
        className="sm:justify-self-end"
      >
        {busy ? "Making its token…" : "Add agent"}
      </Button>
    </form>
  );
}

/** Shown once: the server keeps no copy of the token. */
export function AgentSetup({
  token,
  origin,
  onDone,
}: {
  token: string;
  origin: string;
  onDone?: () => void;
}) {
  const [app, setApp] = useState<AgentApp>("claude");
  const [copied, setCopied] = useState<AgentApp>();
  const setup = setupFor(app, origin, token);
  return (
    <div className="grid gap-4">
      <p className="text-ink-2">
        Copy this now. The token in it is shown only once, and whoever has it
        can read your money.
      </p>
      <SegmentedControl
        label="Agent"
        value={app}
        onChange={setApp}
        options={APPS}
        className="flex w-full"
      />
      <div>
        <p className="text-small text-ink-2">{setup.where}</p>
        <pre
          data-slot="setup"
          className="mt-2 rounded-control bg-sunken px-3 py-2.5 text-small wrap-anywhere whitespace-pre-wrap select-all"
        >
          {setup.text}
        </pre>
      </div>
      <p className="text-small text-ink-2">
        Then ask it: <q>How is my month going?</q>
      </p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button onClick={onDone}>Done</Button>
        <Button
          variant="primary"
          className="sm:min-w-28"
          onClick={async () => {
            if (await copyText(setup.text)) setCopied(app);
            else notify("Couldn’t copy", undefined, "Select the text instead.");
          }}
        >
          {copied === app ? (
            <>
              <CheckIcon className="tick size-4" strokeWidth="2.4" /> Copied
            </>
          ) : (
            "Copy"
          )}
        </Button>
      </div>
    </div>
  );
}

function Row({ agent, onRemove }: { agent: Agent; onRemove: () => void }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3 md:px-6">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 font-medium wrap-anywhere">
            {agent.name}
          </span>
          <Tag tone={agent.scope === "write" ? "accent" : "neutral"}>
            {SCOPES.find((s) => s.value === agent.scope)!.short}
          </Tag>
        </p>
        <p className="text-small text-ink-3">
          {agent.lastUsedAt
            ? `Last used ${ago(agent.lastUsedAt)}`
            : `Added ${ago(agent.createdAt)}, not used yet`}
        </p>
      </div>
      <ConfirmDialog
        trigger={
          <Button size="sm" variant="quiet" aria-label={`Remove ${agent.name}`}>
            Remove
          </Button>
        }
        title={`Remove ${agent.name}?`}
        description="Its token stops working at once. What it did stays, and other agents carry on."
        confirmLabel="Remove"
        onConfirm={onRemove}
      />
    </li>
  );
}

export function AgentsView({
  agents,
  failedToLoad = false,
  adding,
  made,
  busy = false,
  problem,
  origin,
  onOpen,
  onAdd,
  onRemove,
  onRetry,
}: {
  /** Undefined until they arrive. */
  agents: Agent[] | undefined;
  failedToLoad?: boolean;
  /** The dialog is open. */
  adding: boolean;
  /** The one just added, with its token. */
  made?: { name: string; token: string };
  busy?: boolean;
  problem?: string;
  origin: string;
  onOpen: (open: boolean) => void;
  onAdd: (agent: NewAgent) => void;
  onRemove: (agent: Agent) => void;
  onRetry: () => void;
}) {
  const add = (
    <Button
      variant={agents?.length ? "secondary" : "primary"}
      size={agents?.length ? "sm" : undefined}
      onClick={() => onOpen(true)}
    >
      Add an agent
    </Button>
  );
  return (
    <Panel>
      {!agents ? (
        failedToLoad ? (
          <ErrorState
            headingLevel={3}
            title="Couldn’t load your agents"
            onRetry={onRetry}
          >
            They can still connect. Check the server is running and try again.
          </ErrorState>
        ) : (
          <div
            role="status"
            aria-label="Loading agents"
            className="grid gap-3 p-4 md:p-6"
          >
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-56" />
          </div>
        )
      ) : agents.length === 0 ? (
        <EmptyState
          headingLevel={3}
          title="Ask about your money anywhere"
          actions={add}
        >
          Connect Claude, Codex, Cursor or any agent that speaks MCP. Each gets
          its own token and only the access you choose.
        </EmptyState>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {agents.map((agent) => (
              <Row
                key={agent.id}
                agent={agent}
                onRemove={() => onRemove(agent)}
              />
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4 md:px-6">
            <p className="max-w-[40ch] text-small text-ink-3">
              A token limits what an agent does here. It is not a lock on your
              data: anyone on your network can open this page.
            </p>
            {add}
          </div>
        </>
      )}
      <Dialog
        open={adding}
        onOpenChange={onOpen}
        title={made ? `Connect ${made.name}` : "Add an agent"}
      >
        {made ? (
          <AgentSetup
            token={made.token}
            origin={origin}
            onDone={() => onOpen(false)}
          />
        ) : (
          <AddForm busy={busy} problem={problem} onAdd={onAdd} />
        )}
      </Dialog>
    </Panel>
  );
}

export function AgentsSection() {
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const query = useQuery({
    queryKey: keys.agents,
    queryFn: async ({ signal }) =>
      (await unwrap(api.GET("/api/v1/agents", { signal }))).items,
  });
  const refresh = () => client.invalidateQueries({ queryKey: keys.agents });
  const add = useMutation({
    mutationFn: (body: NewAgent) =>
      unwrap(api.POST("/api/v1/agents", { body })),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: ({ id }: Agent) =>
      unwrap(api.DELETE("/api/v1/agents/{id}", { params: { path: { id } } })),
    onSuccess: (_, { name }) => notify(`${name} removed`),
    onError: () =>
      notify("Couldn’t remove it", undefined, "Its token still works."),
    onSettled: refresh,
  });
  return (
    <AgentsView
      agents={query.data}
      failedToLoad={query.isError}
      adding={adding}
      made={add.data && { name: add.data.agent.name, token: add.data.token }}
      busy={add.isPending}
      problem={
        !add.isError
          ? undefined
          : add.error instanceof ApiError
            ? add.error.message
            : "Couldn’t add it. Try again."
      }
      origin={location.origin}
      onOpen={(open) => {
        if (open) add.reset();
        setAdding(open);
      }}
      onAdd={(agent) => add.mutate(agent)}
      onRemove={(agent) => remove.mutate(agent)}
      onRetry={() => void query.refetch()}
    />
  );
}
