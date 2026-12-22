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
        <h1 tabIndex={-1} data-route-heading="" className="text-title">
          {title}
        </h1>
        {aside && <p className="text-aside text-ink-3">{aside}</p>}
      </div>
      {actions}
    </header>
  );
}
