// The rules, read top to bottom as they run.
import type { ReactNode } from "react";
import { CategoryChip } from "@/components/category";
import { AlertIcon } from "@/components/icons";
import { Reorder } from "@/components/reorder";
import { Tag } from "@/components/tag";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { RulesArt } from "@/shell/art";
import { PageHeader } from "@/shell/page-header";
import type { Category } from "@/types";
import type { Status } from "../shared";
import { spoken, type Piece } from "./words.ts";

export interface RuleLine {
  id: string;
  pieces: Piece[];
  enabled: boolean;
  /** Why the app switched it off, if it did. */
  offReason: string | null;
  /** Unknown while it is counted. */
  counts?: { matched: number; applied: number };
}
export type RulesProps = Status & {
  rules: RuleLine[];
  category: (id: string) => Category | null;
  /** What applying the rules to everything already here would change. */
  behind: number;
  onNew: () => void;
  onOpen: (id: string) => void;
  onSwitch: (id: string, enabled: boolean) => void;
  onOrder: (ids: string[]) => void;
  onBehind: () => void;
};

export function Sentence({
  pieces,
  category,
}: {
  pieces: Piece[];
  category: (id: string) => Category | null;
}) {
  return pieces.map((piece, i) =>
    "text" in piece ? (
      piece.strong ? (
        <strong key={i} className="font-semibold text-ink">
          {piece.text}
        </strong>
      ) : (
        <span key={i}>{piece.text}</span>
      )
    ) : (
      <CategoryChip
        key={i}
        category={
          category(piece.category) ?? {
            id: piece.category,
            name: piece.name,
            emoji: "?",
            color: 1,
            type: "regular",
          }
        }
        className="-my-1 align-middle"
      />
    ),
  );
}

const times = (n: number) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? "transaction" : "transactions"}`;

function countWords({ enabled, counts }: RuleLine): ReactNode {
  if (!enabled) return "Off, so it isn’t applied to anything new";
  if (!counts) return <Skeleton className="inline-block h-3 w-36" />;
  if (!counts.matched) return "Nothing has matched yet";
  if (counts.applied === counts.matched)
    return `Applied to ${times(counts.applied)}`;
  return `Applied to ${counts.applied.toLocaleString("en-US")} of the ${times(counts.matched)} it matches`;
}

export function Rules(p: RulesProps) {
  const add = (
    <Button variant="primary" onClick={p.onNew}>
      New rule
    </Button>
  );
  return (
    <div className="max-w-4xl">
      <PageHeader
        title="Rules"
        aside="Teach it once."
        actions={p.status === "ready" && add}
      />
      {p.status === "failed" ? (
        <Panel>
          <ErrorState title="Couldn’t load your rules" onRetry={p.retry}>
            They’re safe, and still run on whatever comes in. Try again in a
            moment.
          </ErrorState>
        </Panel>
      ) : p.status === "empty" ? (
        <Panel>
          <EmptyState
            art={<RulesArt />}
            title="Let the filing do itself"
            actions={add}
            className="py-10 md:py-16"
          >
            A rule reads like a sentence: when the merchant is Corner Coffee,
            set the category to Coffee. You see every change before it happens,
            and can undo it.
          </EmptyState>
        </Panel>
      ) : (
        <div className="grid gap-4">
          <p className="max-w-[60ch] text-body text-ink-2">
            They run from top to bottom on everything new. Where two disagree,
            the lower one wins. What you set by hand always stays.
          </p>
          <Panel className="overflow-hidden px-1 md:px-3">
            {p.status === "loading" ? (
              <div role="status" aria-label="Loading rules">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="flex min-h-22 items-center gap-3 border-b border-line px-3 last:border-0"
                  >
                    <span className="grid flex-1 gap-2.5">
                      <Skeleton className="h-4 w-4/5" />
                      <Skeleton className="h-3 w-1/3" />
                    </span>
                    <Skeleton className="h-6 w-10 rounded-full" />
                  </div>
                ))}
              </div>
            ) : (
              <Reorder
                label="Rules, in the order they run"
                entries={p.rules.map((rule) => ({
                  id: rule.id,
                  name: spoken(rule.pieces),
                }))}
                onOrder={p.onOrder}
              >
                {(entry) => {
                  const rule = p.rules.find((r) => r.id === entry.id)!;
                  return (
                    <div
                      data-rule={rule.id}
                      className="flex min-h-22 min-w-0 flex-1 items-center gap-3 py-2 pr-2"
                    >
                      <button
                        type="button"
                        onClick={() => p.onOpen(rule.id)}
                        className="group min-w-0 flex-1 rounded-control py-1 text-left"
                      >
                        <span
                          className={cn(
                            "block leading-7 break-words text-ink-2 decoration-line-strong underline-offset-4 group-hover:underline",
                            !rule.enabled && "text-ink-3 [&_strong]:text-ink-2",
                          )}
                        >
                          <Sentence
                            pieces={rule.pieces}
                            category={p.category}
                          />
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-small text-ink-3">
                          {rule.offReason ? (
                            <Tag tone="warn">
                              <AlertIcon width="12" height="12" />
                              Switched off: {rule.offReason}
                            </Tag>
                          ) : (
                            countWords(rule)
                          )}
                        </span>
                      </button>
                      <Switch
                        hideLabel
                        label={`Use this rule: ${entry.name}`}
                        checked={rule.enabled}
                        onChange={(on) => p.onSwitch(rule.id, on)}
                      />
                    </div>
                  );
                }}
              </Reorder>
            )}
          </Panel>
          {p.behind > 0 && p.status === "ready" && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-1">
              <p className="text-small text-ink-2">
                {times(p.behind)} from before{" "}
                {p.behind === 1 ? "doesn’t" : "don’t"} follow these rules yet.
              </p>
              <Button size="sm" onClick={p.onBehind}>
                See what would change
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
