import { PlusIcon } from "@/components/icons";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

const variants = {
  primary: "bg-accent text-on-accent hover:bg-accent-hover font-semibold",
  secondary:
    "bg-surface text-ink border border-line-strong hover:bg-hover font-medium",
  quiet: "text-ink-2 hover:bg-sunken hover:text-ink font-medium",
  danger: "bg-over-wash text-over hover:brightness-95 font-semibold",
};
const sizes = {
  sm: "min-h-11 px-3 text-small md:min-h-8",
  md: "min-h-11 px-4 text-body md:min-h-9",
};

export interface ButtonStyle {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
}

/** The same look for links that act as buttons. */
export const buttonClass = ({
  variant = "secondary",
  size = "md",
}: ButtonStyle = {}) =>
  cn(
    "inline-flex items-center justify-center gap-2 rounded-control whitespace-nowrap",
    "transition-[background-color,color,filter,transform] duration-(--dur-fast) ease-(--ease)",
    "active:scale-[0.98] motion-reduce:active:scale-100 disabled:pointer-events-none disabled:opacity-55",
    variants[variant],
    sizes[size],
  );

export function Button({
  variant,
  size,
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & ButtonStyle) {
  return (
    <button
      type={type}
      className={cn(buttonClass({ variant, size }), className)}
      {...props}
    />
  );
}

export function IconButton({
  label,
  children,
  className,
  ...props
}: ComponentProps<"button"> & { label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-control text-ink-2 md:size-9",
        "transition-colors duration-(--dur-fast) hover:bg-sunken hover:text-ink",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function AddLabel({ item }: { item: string }) {
  return (
    <>
      <PlusIcon width="18" height="18" />
      Add {item}
    </>
  );
}
