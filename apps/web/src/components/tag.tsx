import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const tones = {
  neutral: "bg-sunken text-ink-2",
  // A selected row is washed in the same colour; the tag turns to surface there.
  accent: "bg-accent-wash text-accent-ink in-data-selected:bg-surface",
  good: "bg-good-wash text-good",
  warn: "bg-warn-wash text-warn",
  over: "bg-over-wash text-over",
};

export function Tag({
  tone = "neutral",
  icon,
  children,
  className,
}: {
  tone?: keyof typeof tones;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-tag px-1.5 py-px text-micro font-medium whitespace-nowrap",
        tones[tone],
        className,
      )}
    >
      {icon}
      {children}
    </span>
  );
}
