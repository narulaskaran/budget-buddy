import { cn } from "@/lib/utils";

export function Kbd({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-tag border border-line-strong bg-surface px-1 font-sans text-micro font-medium text-ink-2 shadow-[0_1px_0_var(--line-strong)]",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/** "J K to move · ↵ to confirm". Hidden where there is no keyboard. */
export function KeyHints({
  hints,
  className,
}: {
  hints: { keys: string[]; action: string }[];
  className?: string;
}) {
  return (
    <p
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-1 text-micro text-ink-3 pointer-coarse:hidden",
        className,
      )}
    >
      {hints.map((hint) => (
        <span key={hint.action} className="inline-flex items-center gap-1">
          {hint.keys.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
          <span>{hint.action}</span>
        </span>
      ))}
    </p>
  );
}
