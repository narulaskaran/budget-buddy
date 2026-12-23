import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Category, ChartColor } from "@/types";

export const colorVar = (color: ChartColor) => `var(--chart-${color})`;

const tint = (color: ChartColor) => ({
  background: `color-mix(in srgb, ${colorVar(color)} 16%, var(--surface))`,
});

/** The emoji on its category colour. Say the name too, here or nearby. */
export function CategoryMark({
  category,
  size = "md",
  pending,
  other,
  className,
}: {
  category: Category | null;
  size?: "sm" | "md";
  pending?: boolean;
  /** For rows that need no category: what to show instead of "?". */
  other?: ReactNode;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-category=""
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-control leading-none",
        size === "md" ? "size-9 text-[1.0625rem]" : "size-7 text-small",
        !category &&
          (other
            ? "bg-sunken text-ink-2"
            : "border border-dashed border-control text-ink-3"),
        pending &&
          "outline-[1.5px] outline-offset-2 outline-control outline-dashed",
        className,
      )}
      style={category ? tint(category.color) : undefined}
    >
      {category ? category.emoji : (other ?? "?")}
    </span>
  );
}

export function CategoryChip({
  category,
  className,
}: {
  category: Category | null;
  className?: string;
}) {
  return (
    <span
      data-category=""
      className={cn(
        "inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-tag py-0.5 pr-2 pl-1 text-small font-medium",
        !category && "border border-dashed border-control text-ink-2",
        className,
      )}
      style={category ? tint(category.color) : undefined}
    >
      <span aria-hidden="true" className="w-5 text-center leading-none">
        {category ? category.emoji : "?"}
      </span>
      <span className="truncate">{category?.name ?? "Uncategorized"}</span>
    </span>
  );
}
