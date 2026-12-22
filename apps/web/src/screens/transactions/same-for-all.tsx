// After one transaction is set by hand: the same for the others with its name,
// past and future, as one step.
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { api, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { listKey, usePreview, useRules } from "../rules/data.ts";
import { times } from "../rules/preview.tsx";
import {
  covers,
  doing,
  ruleName,
  sameForAll,
  sentence,
  type Names,
  type Rule,
} from "../rules/words.ts";
import type { Detail as Row } from "./data.ts";

const others = (n: number) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? "other" : "others"}`;

export function SameForAll({ row, names }: { row: Row; names: Names }) {
  const client = useQueryClient();
  const changes = useChanges();
  const rules = useRules();
  const rule = sameForAll(row);
  const known =
    !rule || !rules.data || rules.data.some((saved) => covers(saved, rule));
  const { data: preview, isPlaceholderData } = usePreview(known ? null : rule);
  if (known || !preview || isPlaceholderData) return null;
  // Alone with its name, there is nothing to repeat.
  if ((preview.matchCount ?? 0) < 2) return null;
  const count = preview.matchChanged ?? 0;
  const older = preview.count - count;

  function add() {
    const definition = { ...rule!, name: ruleName(sentence(rule!, names)) };
    const shown: Rule = {
      id: "new",
      priority: Number.MAX_SAFE_INTEGER,
      enabled: true,
      stop: false,
      offReason: null,
      ...definition,
    };
    void changes.run({
      title: preview!.count
        ? `Rule added, ${times(preview!.count)} updated`
        : "Rule added",
      apply: () => {
        client.setQueryData<Rule[]>(listKey, (l) => l && [...l, shown]);
        return () =>
          client.setQueryData<Rule[]>(
            listKey,
            (l) => l && l.filter((r) => r !== shown),
          );
      },
      send: () =>
        unwrap(
          api.POST("/api/v1/rules", {
            body: { ...definition, token: preview!.token },
          }),
        ),
    });
  }

  return (
    <section
      aria-label="Same for all"
      className="grid gap-2 rounded-panel bg-accent-wash p-3"
    >
      <p className="font-medium break-words">
        Same for every “{row.bankMerchant}”?
      </p>
      <p className="text-ink-2">
        {doing(rule.actions, names)}
        {count
          ? `: ${others(count)} already here, and new ones as they arrive.`
          : " as new ones arrive. None of the others here would change."}
        {older > 0 &&
          ` Your other rules would also update ${times(older)} they haven’t reached yet.`}
      </p>
      <Button variant="primary" disabled={changes.pending} onClick={add}>
        {count
          ? `Do the same for ${others(count)}`
          : "Do the same for new ones"}
      </Button>
    </section>
  );
}
