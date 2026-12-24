// The learning part of Settings: whether Budget Buddy files new transactions the
// way this person does, and how much it has been taught.
import type { Learning } from "@budget-buddy/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Tag } from "@/components/tag";
import { Button } from "@/components/ui/button";
import { Panel, Section } from "@/components/ui/panel";
import { notify } from "@/components/ui/toast";
import { api, unwrap } from "@/lib/api";
import { ago } from "@/lib/when";

const key = ["learning"];
const count = (n: number, thing: string) =>
  `${n.toLocaleString("en-US")} ${thing}${n === 1 ? "" : "s"}`;

export function LearningView({
  learning,
  busy = false,
  onSet,
}: {
  learning: Learning;
  busy?: boolean;
  onSet: (on: boolean) => void;
}) {
  const { on } = learning;
  return (
    <Panel className="grid gap-4 p-4 md:p-6" data-slot="learning">
      <div className="flex items-start justify-between gap-3">
        <p>
          Budget Buddy can learn how you file things. It fills in a category for
          each new transaction, says when one looks like a transfer, and puts
          them all in To Review for you to confirm. Everything stays on this
          server.
        </p>
        {on && <Tag tone="good">On</Tag>}
      </div>
      {on && (
        <p className="text-small text-ink-3">
          {learning.learnedAt
            ? `Learned ${ago(learning.learnedAt)} from ${count(learning.categoryLabels, "category choice")} of yours. ${count(learning.unconfirmed, "transaction")} to confirm.`
            : "Learning from your history now."}
        </p>
      )}
      <Button
        className="justify-self-start"
        variant={on ? "secondary" : "primary"}
        disabled={busy}
        onClick={() => onSet(!on)}
      >
        {on ? "Turn off learning" : "Turn on learning"}
      </Button>
    </Panel>
  );
}

export function LearningSection() {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => unwrap(api.GET("/api/v1/learning", { signal })),
    refetchInterval: (query) =>
      query.state.data?.on && !query.state.data.learnedAt ? 2_000 : 60_000,
  });
  if (!data?.available) return null;
  async function set(on: boolean) {
    setBusy(true);
    try {
      client.setQueryData(
        key,
        await unwrap(api.PATCH("/api/v1/learning", { body: { on } })),
      );
      notify(on ? "Learning is on" : "Learning is off");
    } catch {
      notify("Couldn’t change it", undefined, "Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section title="Learning" aside="Less to file by hand.">
      <LearningView learning={data} busy={busy} onSet={(on) => void set(on)} />
    </Section>
  );
}
