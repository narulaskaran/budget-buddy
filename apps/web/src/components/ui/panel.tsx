import type { ComponentProps, ReactNode } from "react";
import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * A bounded surface, for a form, a chart or a table that has to hold together.
 * Never put a Panel inside a Panel. A list needs no box: use `Rows`.
 */
export function Panel({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-panel=""
      className={cn("rounded-panel border border-line bg-surface", className)}
      {...props}
    />
  );
}

/**
 * A list straight on the page: a rule above it and hairlines between its rows,
 * so that names and figures line up with everything around them.
 */
export function Rows({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-panel=""
      className={cn("border-t border-line-strong", className)}
      {...props}
    />
  );
}

export function Section({
  title,
  aside,
  action,
  children,
  className,
}: {
  title: string;
  aside?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("min-w-0", className)}>
      <header className="mb-1.5 flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <h2 id={id} className="text-heading">
            {title}
          </h2>
          {aside && <p className="text-small text-ink-3">{aside}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
