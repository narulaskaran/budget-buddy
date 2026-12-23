import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The page's one block of colour. Its tone says how things stand, always with
 * words that say the same: `good` on track, `warn` running ahead, `over` spent.
 * `plain` is for an answer with nothing to compare it with, and for loading.
 */
export function Answer({
  tone,
  children,
  className,
}: {
  tone: "good" | "warn" | "over" | "plain";
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-tone={tone}
      className={cn(
        "rounded-panel p-5 md:p-7",
        tone === "plain" ? "bg-surface shadow-panel" : "answer",
        className,
      )}
    >
      {children}
    </div>
  );
}
