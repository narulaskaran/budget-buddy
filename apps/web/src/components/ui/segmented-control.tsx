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
        "inline-flex max-w-full gap-1 rounded-full bg-sunken p-1",
        className,
      )}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          className="flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-3 text-small font-medium whitespace-nowrap text-ink-2 transition-colors duration-(--dur-fast) hover:text-ink data-pressed:bg-surface data-pressed:text-ink data-pressed:shadow-panel md:min-h-8 dark:data-pressed:bg-line-strong"
        >
          {option.icon}
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
