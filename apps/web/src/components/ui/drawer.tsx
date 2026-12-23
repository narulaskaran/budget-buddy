import { Drawer as Base } from "@base-ui/react/drawer";
import type { ReactElement, ReactNode, RefObject } from "react";
import { CloseIcon } from "@/components/icons";
import { usePhone } from "@/lib/use-media";
import { IconButton } from "./button.tsx";

/** From the right with a mouse, from the bottom on a phone. Swipe or Esc to close. */
export function Drawer({
  trigger,
  title,
  description,
  children,
  open,
  onOpenChange,
  initialFocus,
}: {
  trigger?: ReactElement;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** What gets the keys when it opens, instead of the close button. */
  initialFocus?: RefObject<HTMLElement | null>;
}) {
  const phone = usePhone();
  return (
    <Base.Root
      open={open}
      onOpenChange={onOpenChange}
      swipeDirection={phone ? "down" : "right"}
    >
      {trigger && <Base.Trigger render={trigger} />}
      <Base.Portal>
        <Base.Backdrop className="scrim" />
        <Base.Viewport className="fixed inset-0 z-50 flex items-end justify-end md:items-stretch">
          <Base.Popup
            initialFocus={initialFocus}
            data-side={phone ? "bottom" : "right"}
            className="drawer-popup flex max-h-[88dvh] w-full flex-col bg-raised shadow-modal md:max-h-none md:w-[27.5rem]"
          >
            <div
              aria-hidden="true"
              className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line-strong md:hidden"
            />
            <header className="flex items-start justify-between gap-4 px-5 pt-3 pb-3 md:pt-5">
              <div className="min-w-0">
                <Base.Title className="text-figure break-words">
                  {title}
                </Base.Title>
                {description && (
                  <Base.Description className="text-small text-ink-3">
                    {description}
                  </Base.Description>
                )}
              </div>
              <Base.Close
                render={
                  <IconButton label="Close" className="-mr-2">
                    <CloseIcon />
                  </IconButton>
                }
              />
            </header>
            <Base.Content className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
              {children}
            </Base.Content>
          </Base.Popup>
        </Base.Viewport>
      </Base.Portal>
    </Base.Root>
  );
}
