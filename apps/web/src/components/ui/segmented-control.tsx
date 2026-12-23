import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A few choices, all visible. */
export function SegmentedControl<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; icon?: ReactNode }[];
  className?: string;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      value={[value]}
      onValueChange={(next) => next[0] && onChange(next[0] as T)}
      className={cn(
        "inline-flex max-w-full gap-0.5 rounded-control bg-sunken p-0.5",
        className,
      )}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          className="flex min-h-11 min-w-0 flex-auto items-center justify-center gap-2 rounded-[6px] px-3 text-small font-medium whitespace-nowrap text-ink-2 transition-colors duration-(--dur-fast) hover:text-ink data-pressed:bg-surface data-pressed:text-ink data-pressed:font-semibold data-pressed:shadow-[0_1px_2px_rgb(20_40_64/0.16)] md:min-h-7.5 dark:data-pressed:bg-line-strong"
        >
          {option.icon}
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
