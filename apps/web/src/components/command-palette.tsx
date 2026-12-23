import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog } from "@base-ui/react/dialog";
import type { ReactNode } from "react";
import { SearchIcon } from "@/components/icons";
import { Kbd } from "./ui/kbd.tsx";

export interface Command {
  id: string;
  label: string;
  group: string;
  keywords?: string;
  hint?: string;
  /** Shown before the label. */
  mark?: ReactNode;
  /** A second, quieter line. */
  detail?: string;
  /** Shown at the end of the row, such as an amount. */
  aside?: ReactNode;
  run: () => void;
}

/** Jump anywhere or do anything by name. */
export default function CommandPalette({
  commands,
  open,
  onOpenChange,
  onText,
  looking = false,
  failed = false,
}: {
  commands: Command[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What is typed, for a caller that looks further than its commands. */
  onText?: (text: string) => void;
  /** Still looking, so an empty list is not the answer yet. */
  looking?: boolean;
  /** Looking further didn't work, so an empty list proves nothing. */
  failed?: boolean;
}) {
  const groups = [...new Set(commands.map((command) => command.group))].map(
    (group) => ({
      group,
      items: commands.filter((command) => command.group === group),
    }),
  );
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="scrim" />
        <Dialog.Popup className="modal-pop fixed top-[max(1rem,12dvh)] left-1/2 z-50 flex max-h-[min(32rem,76dvh)] w-[min(36rem,calc(100vw-1.5rem))] -translate-x-1/2 flex-col overflow-hidden rounded-panel border border-(--panel-edge) bg-raised shadow-modal">
          <Dialog.Title className="sr-only">Search and commands</Dialog.Title>
          <Autocomplete.Root
            open
            inline
            autoHighlight="always"
            keepHighlight
            items={groups}
            onValueChange={onText}
            itemToStringValue={(command: Command) =>
              `${command.label} ${command.keywords ?? ""}`
            }
          >
            <div className="flex items-center gap-3 border-b border-line px-4 has-focus-visible:border-focus has-focus-visible:shadow-[inset_0_-1px_0_var(--focus)]">
              <SearchIcon className="shrink-0 text-ink-3" />
              <Autocomplete.Input
                aria-label="Search"
                placeholder={
                  onText
                    ? "Find a transaction, category or screen"
                    : "Jump to a screen or an action"
                }
                className="h-14 min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-ink-3"
              />
              <Kbd className="pointer-coarse:hidden">Esc</Kbd>
            </div>
            <Autocomplete.Empty className="px-4 py-8 text-center text-ink-3 empty:hidden">
              {looking
                ? "Looking…"
                : failed
                  ? "Couldn’t search your transactions. Your data is fine; try again in a moment."
                  : "Nothing by that name. Try a merchant, or “budgets”."}
            </Autocomplete.Empty>
            <Autocomplete.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 data-empty:hidden">
              {(section: (typeof groups)[number]) => (
                <Autocomplete.Group key={section.group} items={section.items}>
                  <Autocomplete.GroupLabel className="px-3 pt-3 pb-1 text-micro text-ink-3">
                    {section.group}
                  </Autocomplete.GroupLabel>
                  <Autocomplete.Collection>
                    {(command: Command) => (
                      <Autocomplete.Item
                        key={command.id}
                        value={command}
                        onClick={() => {
                          onOpenChange(false);
                          command.run();
                        }}
                        className="flex min-h-11 cursor-default items-center justify-between gap-3 rounded-control px-3 data-highlighted:bg-accent-wash"
                      >
                        {command.mark}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">
                            {command.label}
                          </span>
                          {command.detail && (
                            <span className="block truncate text-small text-ink-3">
                              {command.detail}
                            </span>
                          )}
                        </span>
                        {command.aside}
                        {command.hint && (
                          <Kbd className="pointer-coarse:hidden">
                            {command.hint}
                          </Kbd>
                        )}
                      </Autocomplete.Item>
                    )}
                  </Autocomplete.Collection>
                </Autocomplete.Group>
              )}
            </Autocomplete.List>
          </Autocomplete.Root>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
