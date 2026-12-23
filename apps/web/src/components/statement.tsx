import type { ComponentProps } from "react";
import { AlertIcon, CheckIcon, ClockIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * The top of a page about money: its few figures on one quiet blue ground, as
 * on a bank statement. One to a page, and never another surface inside it.
 */
export function Statement({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      data-statement=""
      className={cn(
        "rounded-panel bg-statement p-4 md:px-7 md:py-6",
        className,
      )}
      {...props}
    />
  );
}

const verdicts = {
  good: { look: "text-good", Icon: CheckIcon },
  warn: { look: "text-warn", Icon: ClockIcon },
  over: { look: "text-over", Icon: AlertIcon },
};
export type Tone = keyof typeof verdicts;

/** How things stand: a word and a mark beside the figure, never colour alone. */
export function Verdict({ tone, children }: { tone: Tone; children: string }) {
  const { look, Icon } = verdicts[tone];
  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex items-center gap-1 text-small font-semibold whitespace-nowrap",
        look,
      )}
    >
      <Icon width="15" height="15" strokeWidth="2.4" />
      {children}
    </span>
  );
}
