import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Category, ChartColor } from "@/types";

export const colorVar = (color: ChartColor) => `var(--chart-${color})`;

const tint = (color: ChartColor) => ({
  background: `color-mix(in srgb, ${colorVar(color)} 17%, var(--surface))`,
  boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${colorVar(color)} 32%, transparent)`,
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
        "inline-flex shrink-0 items-center justify-center rounded-full leading-none",
        size === "md" ? "size-10 text-[1.125rem]" : "size-7 text-small",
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
        "inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full py-1 pr-2.5 pl-1.5 text-small font-medium",
        !category && "border border-dashed border-control text-ink-2",
        className,
      )}
      style={category ? tint(category.color) : undefined}
    >
      <span aria-hidden="true" className="w-5 text-center leading-none">
        {category ? category.emoji : "?"}
      </span>
      <span className="truncate">{category?.name ?? "Uncategorised"}</span>
    </span>
  );
}
