import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { CheckIcon } from "@/components/icons";
import { relativeDay } from "@/lib/date";
import { flowWord } from "@/lib/money";
import { guessWords, otherWord, transferWords } from "@/lib/question";
import { typeNames, typeOf } from "@/lib/txn-type";
import { cn } from "@/lib/utils";
import type { Category, Guess, Txn, TxnType } from "@/types";
import { CategoryMark } from "./category.tsx";
import { MoneyAmount } from "./money-amount.tsx";
import { Button, buttonClass } from "./ui/button.tsx";
import { KeyHints } from "./ui/kbd.tsx";
import { Rows } from "./ui/panel.tsx";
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
  /** What accepting makes it count as, when that is something else. */
  retype?: TxnType;
  /** The agent that suggested it, if not Budget Buddy. */
  agent?: string;
  /** The likelier answer to a question. Enter takes it. */
  guess?: Guess;
  /** Why it needs more than one tap; the row then opens the transaction. */
  why?: string;
}

/** Two answers are asked for only where nothing is offered to accept. */
const isQuestion = (item: ReviewItem) =>
  !item.suggested && !item.retype && !item.why;

/** "Pay, as income?" */
const offer = ({ txn, suggested, retype }: ReviewItem) =>
  !retype
    ? suggested!.name
    : suggested
      ? `${suggested.name}, as ${typeNames[retype]}`
      : `${typeNames[retype]}, not ${typeNames[typeOf(txn)]}`;

/**
 * To Review: a short queue cleared one decision at a time. J and K (or arrows)
 * move and Enter accepts a suggestion. A question has no suggestion, so Enter
 * does nothing there without a guess: it takes O (own account) or S (spending).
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
      <Rows className="flex items-center gap-4 py-5">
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
      </Rows>
    );

  return (
    <div>
      <Rows className="@container">
        <ul ref={list} aria-label="Transactions to review">
          {items.map((item, index) => {
            const { txn, suggested, retype, agent, guess, why } = item;
            const question = isQuestion(item);
            const name = txn.merchant;
            return (
              <li
                key={txn.id}
                className={cn(
                  "-mx-3 grid transition-[grid-template-rows,opacity] duration-(--dur-base) ease-(--ease)",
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
                    aria-keyshortcuts={
                      !question ? "Enter" : guess ? "Enter o s" : "o s"
                    }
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
                          (key === "s" && "spending") ||
                          (key === "enter" &&
                            guess &&
                            (guess.type === "transfer"
                              ? "own-account"
                              : "spending"));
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
                      "group mx-3 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line py-2.5 -outline-offset-2",
                      "focus-visible:rounded-control focus-visible:bg-accent-wash",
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
                          transfer={txn.transfer}
                        />
                      </div>
                      <p
                        title={question ? txn.bankWords : undefined}
                        className={cn(
                          "text-small text-ink-3",
                          why ? "line-clamp-2" : "truncate",
                        )}
                      >
                        {relativeDay(txn.date, today)} ·{" "}
                        {flowWord(txn.amountCents, txn.transfer)} ·{" "}
                        {why ??
                          (suggested || retype
                            ? agent
                              ? `${agent} suggests ${offer(item)}`
                              : `${offer(item)}?`
                            : guess
                              ? guessWords(guess, txn.amountCents)
                              : transferWords(txn.amountCents).short)}
                        {question && txn.bankWords && ` · ${txn.bankWords}`}
                      </p>
                    </div>
                    <div
                      className={cn(
                        "flex gap-2",
                        // In a narrow column two answers get a line of their own.
                        question &&
                          "w-full pl-12 *:flex-1 @min-[36rem]:w-60 @min-[36rem]:pl-0 @min-[36rem]:*:px-2",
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
                      ) : suggested || retype ? (
                        <Button
                          size="sm"
                          aria-label={`File ${name} ${suggested ? "under" : "as"} ${offer(item)}`}
                          title={`File ${suggested ? "under" : "as"} ${offer(item)}`}
                          onClick={() => answer(item, "confirm")}
                          className="min-w-11 px-0 md:min-w-9"
                        >
                          <CheckIcon width="18" height="18" strokeWidth="2.2" />
                        </Button>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            variant={
                              guess?.type === "transfer" ? "primary" : undefined
                            }
                            onClick={() => answer(item, "own-account")}
                          >
                            Own account
                          </Button>
                          <Button
                            size="sm"
                            variant={
                              guess && guess.type !== "transfer"
                                ? "primary"
                                : undefined
                            }
                            onClick={() => answer(item, "spending")}
                          >
                            {otherWord(txn.amountCents, guess)}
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
      </Rows>
      <Hints
        question={items.some(isQuestion)}
        other={
          items.some((item) => isQuestion(item) && item.txn.amountCents > 0)
            ? "the other"
            : undefined
        }
        accept={items.some(
          (item) => (item.suggested || item.retype || item.guess) && !item.why,
        )}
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
      <Rows className="@container">
        {Array.from({ length: rows }, (_, i) => (
          <div
            key={i}
            className={cn(
              "flex flex-col justify-center gap-4 border-b border-line ",
              i === 0
                ? "h-[7.147rem] md:h-[6.397rem] @min-[36rem]:h-[4.0625rem] md:@min-[36rem]:h-[3.897rem]"
                : "h-[4.0625rem] md:h-[3.897rem]",
            )}
          >
            <div className="flex items-center gap-3">
              <Skeleton className="size-9 rounded-control" />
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
      </Rows>
      {/* Holds the room the key hints will take, however they wrap. */}
      <Hints question className="invisible" />
    </div>
  );
}
