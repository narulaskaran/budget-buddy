import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog as Base } from "@base-ui/react/dialog";
import type { ReactElement, ReactNode } from "react";
import { CloseIcon } from "@/components/icons";
import { Button, IconButton } from "./button.tsx";

const popup =
  "modal-pop fixed top-1/2 left-1/2 z-50 flex max-h-[85dvh] w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-auto rounded-panel border border-(--panel-edge) bg-raised p-6 shadow-modal";

export function Dialog({
  trigger,
  title,
  description,
  children,
  open,
  onOpenChange,
}: {
  trigger?: ReactElement;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <Base.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <Base.Trigger render={trigger} />}
      <Base.Portal>
        <Base.Backdrop className="scrim" />
        <Base.Popup className={popup}>
          <div className="flex items-start justify-between gap-4">
            <Base.Title className="font-serif text-figure font-medium">
              {title}
            </Base.Title>
            <Base.Close
              render={
                <IconButton label="Close" className="-mt-1 -mr-2">
                  <CloseIcon />
                </IconButton>
              }
            />
          </div>
          {description && (
            <Base.Description className="mt-2 text-body text-ink-2">
              {description}
            </Base.Description>
          )}
          {children && <div className="mt-4">{children}</div>}
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}

/** For actions that lose something. Names the loss; focus starts on Cancel. */
export function ConfirmDialog({
  trigger,
  title,
  description,
  confirmLabel,
  onConfirm,
}: {
  trigger: ReactElement;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  onConfirm?: () => void;
}) {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger render={trigger} />
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="scrim" />
        <AlertDialog.Popup className={popup}>
          <AlertDialog.Title className="font-serif text-figure font-medium">
            {title}
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-body text-ink-2">
            {description}
          </AlertDialog.Description>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <AlertDialog.Close render={<Button>Cancel</Button>} />
            <AlertDialog.Close
              render={
                <Button variant="danger" onClick={onConfirm}>
                  {confirmLabel}
                </Button>
              }
            />
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
