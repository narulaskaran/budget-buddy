import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The page's name and what can be done here. On a phone the name sits in the
 * bar at the top, between the mark and search, so the page itself starts at
 * once; `--bar` is that bar's height and `--bar-end` the room its buttons take.
 */
export function PageHeader({
  title,
  aside,
  actions,
  back,
}: {
  title: string;
  aside?: ReactNode;
  actions?: ReactNode;
  /** The way up, for a page inside another. */
  back?: ReactNode;
}) {
  return (
    <header className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 max-md:mt-[calc(var(--bar)*-1)] md:mb-6 md:min-h-10">
      <div className="min-w-0 max-md:flex max-md:min-h-14 max-md:w-full max-md:items-center max-md:pr-(--bar-end) max-md:pl-11 md:flex-1">
        {back && <div className="mb-1 max-md:hidden">{back}</div>}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <h1
            tabIndex={-1}
            data-route-heading=""
            className="text-title break-words max-md:line-clamp-2 max-md:text-[1.25rem]"
          >
            {title}
          </h1>
          {aside && (
            <p className="text-small text-ink-3 max-md:hidden">{aside}</p>
          )}
        </div>
      </div>
      {(back || actions) && (
        <div
          className={cn(
            "flex flex-wrap items-center gap-2 max-md:w-full",
            !actions && "md:hidden",
          )}
        >
          {back && <div className="mr-auto md:hidden">{back}</div>}
          {actions}
        </div>
      )}
    </header>
  );
}

export function PageColumn({
  children,
  narrow = false,
}: {
  children: ReactNode;
  narrow?: boolean;
}) {
  return (
    <div className={cn("mx-auto w-full", narrow ? "max-w-2xl" : "max-w-4xl")}>
      {children}
    </div>
  );
}
