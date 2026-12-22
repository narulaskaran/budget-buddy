import { Tooltip as Tip } from "@base-ui/react/tooltip";
import type { ReactElement, ReactNode } from "react";

/** A hint on hover and focus. Never the only way to learn something. */
export function Tooltip({
  content,
  children,
}: {
  content: ReactNode;
  children: ReactElement;
}) {
  return (
    <Tip.Root>
      <Tip.Trigger render={children} />
      <Tip.Portal>
        <Tip.Positioner sideOffset={6} className="z-60">
          <Tip.Popup className="float-pop flex items-center gap-2 rounded-tag bg-ink px-2 py-1 text-micro text-bg shadow-raised">
            {content}
          </Tip.Popup>
        </Tip.Positioner>
      </Tip.Portal>
    </Tip.Root>
  );
}
