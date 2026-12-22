import type { ReactNode } from "react";

/** The page's name, with one optional remark in plain words. */
export function PageHeader({
  title,
  aside,
  actions,
}: {
  title: string;
  aside?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-2 md:mb-8">
      <div className="min-w-0">
        <h1
          tabIndex={-1}
          data-route-heading=""
          className="font-serif text-title font-medium tracking-[-0.01em]"
        >
          {title}
        </h1>
        {aside && (
          <p className="font-serif text-aside text-ink-3 italic">{aside}</p>
        )}
      </div>
      {actions}
    </header>
  );
}
