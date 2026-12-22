import type { ComponentProps, ReactNode } from "react";
import { useId } from "react";
import { cn } from "@/lib/utils";

/** One level of surface. Never put a Panel inside a Panel. */
export function Panel({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-panel=""
      className={cn(
        "rounded-panel border border-(--panel-edge) bg-surface shadow-panel",
        className,
      )}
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
      <header className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <h2 id={id} className="font-serif text-heading font-[560]">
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
