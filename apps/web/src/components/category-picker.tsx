import { Autocomplete } from "@base-ui/react/autocomplete";
import { Popover } from "@base-ui/react/popover";
import { useState } from "react";
import { ChevronDownIcon, SearchIcon } from "@/components/icons";
import type { Category } from "@/types";
import { cn } from "@/lib/utils";
import { CategoryMark } from "./category.tsx";

/**
 * A category that can be changed where it stands: type a few letters, Enter.
 * The merchant's usual ones come first.
 */
export function CategoryPicker({
  category,
  categories,
  likely = [],
  of,
  onPick,
}: {
  category: Category | null;
  categories: Category[];
  /** Ids to offer first, the likeliest first. */
  likely?: string[];
  /** What it is the category of, for screen readers. */
  of: string;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rank = (c: Category) => {
    const at = likely.indexOf(c.id);
    return at < 0 ? likely.length : at;
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        data-file=""
        aria-label={`${category?.name ?? "Uncategorized"}: change the category of ${of}`}
        className="group/file flex min-h-8 max-w-52 cursor-pointer items-center gap-1 rounded-tag px-1.5 text-small text-ink-2 hover:bg-sunken data-popup-open:bg-sunken"
      >
        <span className={cn("truncate", !category && "font-medium text-warn")}>
          {category?.name ?? "Uncategorized"}
        </span>
        <ChevronDownIcon
          width="14"
          height="14"
          className="shrink-0 text-ink-3 opacity-60 group-hover/file:opacity-100 group-focus-visible/file:opacity-100 group-data-popup-open/file:opacity-100"
        />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="start" className="z-60">
          <Popover.Popup className="float-pop flex max-h-[min(24rem,var(--available-height))] w-72 flex-col overflow-hidden rounded-panel border border-(--panel-edge) bg-raised shadow-raised outline-none">
            <Popover.Title className="sr-only">Category of {of}</Popover.Title>
            <Autocomplete.Root
              open
              inline
              autoHighlight="always"
              keepHighlight
              items={categories.toSorted((a, b) => rank(a) - rank(b))}
              itemToStringValue={(c: Category) => c.name}
            >
              <div className="flex items-center gap-2 border-b border-line px-3 has-focus-visible:border-focus has-focus-visible:shadow-[inset_0_-1px_0_var(--focus)]">
                <SearchIcon
                  width="16"
                  height="16"
                  className="shrink-0 text-ink-3"
                />
                <Autocomplete.Input
                  aria-label="Find category"
                  placeholder="File under…"
                  className="h-11 min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-ink-3"
                />
              </div>
              <Autocomplete.Empty className="px-4 py-6 text-center text-small text-ink-3 empty:hidden">
                No category by that name.
              </Autocomplete.Empty>
              <Autocomplete.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 data-empty:hidden">
                {(c: Category) => (
                  <Autocomplete.Item
                    key={c.id}
                    value={c}
                    onClick={() => {
                      setOpen(false);
                      if (c.id !== category?.id) onPick(c.id);
                    }}
                    className="flex min-h-10 cursor-default items-center gap-2.5 rounded-control px-2 data-highlighted:bg-accent-wash"
                  >
                    <CategoryMark category={c} size="sm" />
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                    {c.id === category?.id ? (
                      <span className="text-micro text-ink-3">Now</span>
                    ) : (
                      likely.includes(c.id) && (
                        <span className="text-micro text-ink-3">
                          Usual here
                        </span>
                      )
                    )}
                  </Autocomplete.Item>
                )}
              </Autocomplete.List>
            </Autocomplete.Root>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
