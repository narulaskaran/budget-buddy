import { Popover as Base } from "@base-ui/react/popover";
import type { ReactElement, ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Popover({
  trigger,
  title,
  children,
  className,
}: {
  trigger: ReactElement;
  /** Read out as the popover's name. */
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Base.Root>
      <Base.Trigger render={trigger} />
      <Base.Portal>
        <Base.Positioner sideOffset={8} align="start" className="z-60">
          <Base.Popup
            className={cn(
              "float-pop max-h-(--available-height) max-w-[calc(100vw-1.5rem)] overflow-auto rounded-panel border border-(--panel-edge) bg-raised p-3 shadow-raised outline-none",
              className,
            )}
          >
            <Base.Title className="sr-only">{title}</Base.Title>
            {children}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
