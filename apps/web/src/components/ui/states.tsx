import type { ReactNode } from "react";
import { AlertIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { Button } from "./button.tsx";

/** What will be here, then what to do next. */
export function EmptyState({
  art,
  title,
  children,
  actions,
  headingLevel = 2,
  className,
}: {
  art?: ReactNode;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  headingLevel?: 2 | 3;
  className?: string;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <div
      className={cn(
        "flex flex-col items-center px-6 py-10 text-center",
        className,
      )}
    >
      {art && <div className="mb-6 w-full max-w-sm">{art}</div>}
      <Heading className="font-serif text-figure font-medium">{title}</Heading>
      <div className="mt-2 max-w-[44ch] text-body text-ink-2">{children}</div>
      {actions && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}

/** What happened, what is safe, what to do. */
export function ErrorState({
  title,
  children,
  onRetry,
  actions,
  headingLevel = 2,
}: {
  title: string;
  children: ReactNode;
  onRetry?: () => void;
  actions?: ReactNode;
  headingLevel?: 1 | 2 | 3;
}) {
  const Heading = `h${headingLevel}` as "h1" | "h2" | "h3";
  return (
    <div
      role="alert"
      className="flex flex-col items-center px-6 py-10 text-center"
    >
      <span className="mb-4 flex size-12 items-center justify-center rounded-full bg-over-wash text-over">
        <AlertIcon width="24" height="24" />
      </span>
      <Heading
        tabIndex={headingLevel === 1 ? -1 : undefined}
        data-route-heading={headingLevel === 1 ? "" : undefined}
        className="font-serif text-figure font-medium"
      >
        {title}
      </Heading>
      <div className="mt-2 max-w-[44ch] text-body text-ink-2">{children}</div>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        {onRetry && (
          <Button variant="primary" onClick={onRetry}>
            Try again
          </Button>
        )}
        {actions}
      </div>
    </div>
  );
}
