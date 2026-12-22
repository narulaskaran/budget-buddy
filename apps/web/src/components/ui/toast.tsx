import { Toast } from "@base-ui/react/toast";
import { CloseIcon } from "@/components/icons";

export const toasts = Toast.createToastManager();

/** A short confirmation with a way back. */
export function notify(title: string, undo?: () => void, description?: string) {
  const id = toasts.add({
    title,
    description,
    timeout: undo ? 8000 : 4000,
    actionProps: undo && {
      children: "Undo",
      onClick: () => {
        undo();
        toasts.close(id);
      },
    },
  });
  return id;
}

/** A part that was asked for and never arrived. */
export function notifyLoadFailure(what: string) {
  toasts.add({
    title: `Couldn’t open ${what}`,
    description: "Check your connection, then try again.",
    priority: "high",
    timeout: 8000,
    actionProps: { children: "Reload", onClick: () => location.reload() },
  });
}

function Stack() {
  const { toasts: list } = Toast.useToastManager();
  return list.map((toast) => (
    <Toast.Root
      key={toast.id}
      toast={toast}
      className="toast pointer-events-auto rounded-control border border-(--panel-edge) bg-raised shadow-raised"
    >
      <Toast.Content className="flex items-center gap-2 py-2 pr-2 pl-4">
        <div className="min-w-0 flex-1">
          <Toast.Title className="text-body font-medium break-words" />
          <Toast.Description className="text-small text-ink-3" />
        </div>
        <Toast.Action className="min-h-11 shrink-0 rounded-control px-3 font-semibold text-accent-ink hover:bg-accent-wash md:min-h-9" />
        <Toast.Close
          aria-label="Dismiss"
          className="flex size-11 shrink-0 items-center justify-center rounded-control text-ink-3 hover:bg-sunken md:size-9"
        >
          <CloseIcon />
        </Toast.Close>
      </Toast.Content>
    </Toast.Root>
  ));
}

export function Toaster() {
  return (
    <Toast.Provider toastManager={toasts} limit={3}>
      <Toast.Portal>
        <Toast.Viewport className="pointer-events-none fixed max-md:[body:has([data-review-bar])_&]:top-3 max-md:[body:has([data-review-bar])_&]:bottom-auto max-md:[body:has([data-detail])_&]:top-3 max-md:[body:has([data-detail])_&]:bottom-auto md:[body:has([data-detail])_&]:right-auto md:[body:has([data-detail])_&]:left-6 right-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] left-3 z-70 flex flex-col-reverse gap-2 md:right-6 md:bottom-6 md:left-auto md:w-96">
          <Stack />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}
