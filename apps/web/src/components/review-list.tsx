import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { CheckIcon } from "@/components/icons";
import { relativeDay } from "@/lib/date";
import { transferWords } from "@/lib/question";
import { cn } from "@/lib/utils";
import type { Category, Txn } from "@/types";
import { CategoryMark } from "./category.tsx";
import { MoneyAmount } from "./money-amount.tsx";
import { Button, buttonClass } from "./ui/button.tsx";
import { KeyHints } from "./ui/kbd.tsx";
import { Panel } from "./ui/panel.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

export type Answer = "confirm" | "own-account" | "spending";

function Hints({
  question,
  other = "spending",
  accept = true,
  className,
}: {
  question: boolean;
  /** What S answers. */
  other?: string;
  accept?: boolean;
  className?: string;
}) {
  return (
    <KeyHints
      className={cn("mt-2 px-1", className)}
      hints={[
        { keys: ["J", "K"], action: "move" },
        ...(accept ? [{ keys: ["↵"], action: "accept" }] : []),
        ...(question
          ? [
              { keys: ["O"], action: "own account" },
              { keys: ["S"], action: other },
            ]
          : []),
      ]}
    />
  );
}

export interface ReviewItem {
  txn: Txn;
  /** The likely category. Without one the row asks about a transfer. */
  suggested?: Category;
  /** The agent that suggested it, if not Budget Buddy. */
  agent?: string;
  /** Why it needs more than one tap; the row then opens the transaction. */
  why?: string;
}

/**
 * To Review: a short queue cleared one decision at a time. J and K (or arrows)
 * move and Enter accepts a suggestion. A question has no suggestion, so Enter
 * does nothing there: it takes O (own account) or S (spending).
 */
export function ReviewList({
  items,
  today,
  onAnswer,
  onOpen,
}: {
  items: ReviewItem[];
  today: string;
  onAnswer: (item: ReviewItem, answer: Answer) => void;
  /** Opens the transaction. Without it, the rows lead nowhere. */
  onOpen?: (item: ReviewItem) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [leaving, setLeaving] = useState<string>();

  const rows = () => [
    ...(list.current?.querySelectorAll<HTMLElement>("[data-review]") ?? []),
  ];
  const move = (from: HTMLElement, by: number) => {
    const all = rows();
    all[Math.min(all.length - 1, Math.max(0, all.indexOf(from) + by))]?.focus();
  };

  const answer = (item: ReviewItem, choice: Answer) => {
    if (leaving) return;
    const all = rows();
    const index = all.findIndex((row) => row.dataset.review === item.txn.id);
    const next = (all[index + 1] ?? all[index - 1])?.dataset.review;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    setLeaving(item.txn.id);
    setTimeout(
      () => {
        setLeaving(undefined);
        onAnswer(item, choice);
        requestAnimationFrame(() =>
          rows()
            .find((row) => row.dataset.review === next)
            ?.focus(),
        );
      },
      still ? 0 : 200,
    );
  };

  if (items.length === 0)
    return (
      <Panel className="flex items-center gap-4 p-5">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-good-wash text-good">
          <CheckIcon
            className="tick"
            width="24"
            height="24"
            strokeWidth="2.4"
          />
        </span>
        <div>
          <p className="text-heading">All caught up</p>
          <p className="text-small text-ink-3">
            Nothing needs a look. Enjoy the rest of your day.
          </p>
        </div>
      </Panel>
    );

  return (
    <div>
      <Panel className="@container overflow-hidden py-1">
        <ul ref={list} aria-label="Transactions to review">
          {items.map((item, index) => {
            const { txn, suggested, agent, why } = item;
            const question = !suggested && !why;
            const name = txn.merchant;
            return (
              <li
                key={txn.id}
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-(--dur-base) ease-(--ease)",
                  leaving === txn.id
                    ? "grid-rows-[0fr] opacity-0"
                    : "grid-rows-[1fr]",
                )}
              >
                <div className="min-h-0 overflow-hidden">
                  <div
                    data-review={txn.id}
                    tabIndex={0}
                    role="group"
                    aria-label={`${name}, review ${index + 1} of ${items.length}`}
                    aria-keyshortcuts={question ? "o s" : "Enter"}
                    onKeyDown={(event) => {
                      const row = event.currentTarget;
                      if (
                        event.target !== row ||
                        event.metaKey ||
                        event.ctrlKey ||
                        event.altKey
                      )
                        return;
                      const key = event.key.toLowerCase();
                      const choice = !question
                        ? key === "enter" && !why && "confirm"
                        : (key === "o" && "own-account") ||
                          (key === "s" && "spending");
                      if (key === "j" || key === "arrowdown") move(row, 1);
                      else if (key === "k" || key === "arrowup") move(row, -1);
                      else if (why && key === "enter") onOpen?.(item);
                      else if (choice) {
                        // A held key must not clear the whole queue.
                        if (!event.repeat) answer(item, choice);
                      } else return;
                      event.preventDefault();
                    }}
                    className={cn(
                      "group flex flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-line px-3 py-3 -outline-offset-2 sm:gap-x-3 sm:px-4 md:px-5",
                      "focus-visible:bg-accent-wash",
                      index === items.length - 1 && "border-b-0",
                    )}
                  >
                    <CategoryMark category={suggested ?? txn.category} />
                    {/* The amount shares the name's line, so the line under it
                        has the whole width. */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2 sm:gap-3">
                        <p
                          className="line-clamp-2 min-w-0 flex-1 font-medium break-words sm:line-clamp-1"
                          title={name}
                        >
                          {onOpen ? (
                            <Link
                              to="/transactions/$id"
                              params={{ id: txn.id }}
                              tabIndex={-1}
                              className="hover:underline"
                            >
                              {name}
                            </Link>
                          ) : (
                            name
                          )}
                        </p>
                        <MoneyAmount
                          cents={txn.amountCents}
                          kind="flow"
                          size="row"
                          neutral={txn.transfer}
                        />
                      </div>
                      <p
                        className={cn(
                          "text-small text-ink-3",
                          why ? "line-clamp-2" : "truncate",
                        )}
                      >
                        {relativeDay(txn.date, today)} ·{" "}
                        {why ??
                          (suggested
                            ? agent
                              ? `${agent} suggests ${suggested.name}`
                              : `${suggested.name}?`
                            : transferWords(txn.amountCents).short)}
                      </p>
                    </div>
                    <div
                      className={cn(
                        "flex gap-2",
                        // In a narrow column two answers get a line of their own.
                        question &&
                          "w-full justify-end pl-13 @min-[36rem]:w-auto @min-[36rem]:pl-0",
                      )}
                    >
                      {why ? (
                        <Link
                          to="/transactions/$id"
                          params={{ id: txn.id }}
                          aria-label={`Look at ${name}`}
                          className={buttonClass({ size: "sm" })}
                        >
                          Look
                        </Link>
                      ) : suggested ? (
                        <Button
                          size="sm"
                          aria-label={`File ${name} under ${suggested.name}`}
                          title={`File under ${suggested.name}`}
                          onClick={() => answer(item, "confirm")}
                          className="min-w-11 px-0 md:min-w-9"
                        >
                          <CheckIcon width="18" height="18" strokeWidth="2.2" />
                        </Button>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            onClick={() => answer(item, "own-account")}
                          >
                            Own account
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => answer(item, "spending")}
                          >
                            {transferWords(txn.amountCents).other}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
      <Hints
        question={items.some((item) => !item.suggested && !item.why)}
        other={
          items.some(
            (item) => !item.suggested && !item.why && item.txn.amountCents > 0,
          )
            ? "the other"
            : undefined
        }
        accept={items.some((item) => item.suggested && !item.why)}
      />
    </div>
  );
}

/**
 * Questions change the number, so they lead the queue: the first placeholder is
 * the taller, two-button row.
 */
export function ReviewListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div>
      <Panel className="@container overflow-hidden py-1">
        {Array.from({ length: rows }, (_, i) => (
          <div
            key={i}
            className={cn(
              "flex flex-col justify-center gap-4 border-b border-line px-4 last:border-0 md:px-5",
              i === 0
                ? "h-[7.375rem] md:h-[6.625rem] @min-[36rem]:h-[4.3125rem] md:@min-[36rem]:h-[4.125rem]"
                : "h-[4.3125rem] md:h-[4.125rem]",
            )}
          >
            <div className="flex items-center gap-3">
              <Skeleton className="size-10 rounded-full" />
              <span className="flex-1">
                <Skeleton className="mb-2 h-3.5 w-2/5" />
                <Skeleton className="h-3 w-3/5" />
              </span>
              <Skeleton className="h-3.5 w-14" />
            </div>
            {i === 0 && (
              <Skeleton className="ml-auto h-8 w-52 rounded-control @min-[36rem]:hidden" />
            )}
          </div>
        ))}
      </Panel>
      {/* Holds the room the key hints will take, however they wrap. */}
      <Hints question className="invisible" />
    </div>
  );
}
