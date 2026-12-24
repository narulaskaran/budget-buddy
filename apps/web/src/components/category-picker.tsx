import { Autocomplete } from "@base-ui/react/autocomplete";
import { Popover } from "@base-ui/react/popover";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { ChevronDownIcon, SearchIcon } from "@/components/icons";
import {
  categoryKind,
  noCategory,
  ofType,
  TYPES,
  typeNames,
} from "@/lib/txn-type";
import { cn } from "@/lib/utils";
import type { Category, TxnType } from "@/types";
import { CategoryMark } from "./category.tsx";
import { Button } from "./ui/button.tsx";

/** A line of the list: a category, none at all, or the way to the rest. */
type Line = { id: string; name: string; category?: Category };
const NONE = "none";
const REST = "rest";

interface ChoiceProps {
  categories: Category[];
  /**
   * What is being filed counts as this, so only these are offered. Without it
   * all are, by type.
   */
  type?: TxnType;
  /**
   * What becomes of the others. Without this they can't be picked.
   * - `ask`: behind "Show all categories", and picking one asks first, since
   *   the type goes with it.
   * - `behind`: there too, but unasked, for what has no type of its own (a bill).
   * - `shown`: listed after those of `type`.
   */
  rest?: "ask" | "behind" | "shown";
  /** What it counts as now, when `type` is only the likely answer. */
  now?: TxnType;
  /** Ids to offer first, the likeliest first. */
  likely?: string[];
  current?: string | null;
  onPick: (category: Category) => void;
  /** Offers having no category at all, by this name. */
  none?: { label: string; onPick: () => void };
}

/**
 * The categories that fit, to type a few letters of and press Enter. Everything
 * that files a transaction uses this, so none can file it under a category of
 * another type.
 */
export function CategoryChoices({
  categories,
  type,
  rest,
  now = type,
  likely = [],
  current,
  onPick,
  none,
  input,
  className,
}: ChoiceProps & {
  input?: RefObject<HTMLInputElement | null>;
  className?: string;
}) {
  const [text, setText] = useState("");
  const [all, showAll] = useState(false);
  const [asking, ask] = useState<Category>();
  // Thinking better of it puts the keys back in the field.
  const [back, goBack] = useState(false);
  const wanted = text.trim().toLowerCase();
  const rank = (c: Category) => {
    const usual = likely.indexOf(c.id);
    if (usual >= 0) return usual;
    return likely.length + (c.name.toLowerCase().startsWith(wanted) ? 0 : 1);
  };
  const found = categories
    .filter((c) => c.name.toLowerCase().includes(wanted))
    .toSorted((a, b) => rank(a) - rank(b));
  const line = (c: Category): Line => ({ id: c.id, name: c.name, category: c });
  const fitting = type ? ofType(found, type) : [];
  const others = TYPES.filter((t) => t !== type).map((t) => ({
    value: typeNames[t],
    items: ofType(found, t).map(line),
  }));
  const hidden = others.reduce((sum, group) => sum + group.items.length, 0);
  const open = !type || all || rest === "shown";
  const groups = [
    // Belongs to no type, so it stands before the first of their names.
    {
      value: "",
      items: none && !wanted ? [{ id: NONE, name: none.label }] : [],
    },
    {
      value: type ? typeNames[type] : "",
      items: [
        ...fitting.map(line),
        ...(rest && !open && hidden > 0
          ? [{ id: REST, name: "Show all categories" }]
          : []),
      ],
    },
    ...(open ? others : []),
  ].filter((group) => group.items.length > 0);

  function pick({ id, category }: Line) {
    if (id === REST) return showAll(true);
    if (!category) return none?.onPick();
    if (
      rest === "ask" &&
      type &&
      category.type !== type &&
      category.type !== now
    )
      return ask(category);
    onPick(category);
  }

  if (asking && now)
    return (
      <div role="group" aria-label="Change the type too?" className="p-4">
        <p className="font-medium">{categoryKind(asking)}.</p>
        <p className="mt-1 text-small text-ink-2">
          Picking it changes the type from {typeNames[now]} to{" "}
          {typeNames[asking.type]}, which can change your totals.
        </p>
        <div className="mt-4 grid gap-2">
          <Button
            variant="primary"
            autoFocus
            onClick={() => {
              onPick(asking);
              ask(undefined);
            }}
          >
            Change to {typeNames[asking.type]}
          </Button>
          <Button
            onClick={() => {
              goBack(true);
              ask(undefined);
            }}
          >
            Keep {typeNames[now]}
          </Button>
        </div>
      </div>
    );
  return (
    <Autocomplete.Root
      open
      inline
      autoHighlight="always"
      keepHighlight
      items={groups}
      filter={null}
      value={text}
      onValueChange={(next, { reason }) => {
        // Pressing a line would otherwise write its name in the field.
        if (reason !== "item-press") setText(next);
      }}
      itemToStringValue={(item: Line) => item.name}
    >
      <div className={cn("flex min-h-0 flex-col", className)}>
        <div className="flex items-center gap-2 border-b border-line px-3 has-focus-visible:border-focus has-focus-visible:shadow-[inset_0_-1px_0_var(--focus)]">
          <SearchIcon width="16" height="16" className="shrink-0 text-ink-3" />
          <Autocomplete.Input
            ref={input}
            autoFocus={back}
            aria-label="Find category"
            placeholder="File under…"
            className="h-11 min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-ink-3"
          />
        </div>
        <Autocomplete.Empty className="px-4 py-6 text-center text-small text-ink-3 empty:hidden">
          No category by that name.
        </Autocomplete.Empty>
        <Autocomplete.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 data-empty:hidden">
          {(group: (typeof groups)[number]) => (
            <Autocomplete.Group key={group.value} items={group.items}>
              <Autocomplete.GroupLabel
                className={cn(
                  "px-2 pt-2 pb-1 text-micro text-ink-3",
                  (!open || !group.value) && "sr-only",
                )}
              >
                {group.value || none?.label}
              </Autocomplete.GroupLabel>
              <Autocomplete.Collection>
                {(item: Line) => (
                  <Autocomplete.Item
                    key={item.id}
                    value={item}
                    onClick={() => pick(item)}
                    className={cn(
                      "flex min-h-11 cursor-default items-center gap-2.5 rounded-control px-2 data-highlighted:bg-accent-wash md:min-h-10",
                      item.id === REST && "font-medium text-accent-ink",
                    )}
                  >
                    {item.category && (
                      <CategoryMark category={item.category} size="sm" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    <span className="text-micro text-ink-3">
                      {item.category &&
                        (item.id === current
                          ? "Now"
                          : likely.includes(item.id) && "Usual here")}
                    </span>
                  </Autocomplete.Item>
                )}
              </Autocomplete.Collection>
            </Autocomplete.Group>
          )}
        </Autocomplete.List>
      </div>
    </Autocomplete.Root>
  );
}

/** The choices, over the control that opens them. */
function Picking({
  trigger,
  title,
  onPick,
  none,
  ...choices
}: ChoiceProps & {
  /** The `Popover.Trigger`. */
  trigger: ReactNode;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      {trigger}
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="start" className="z-60">
          <Popover.Popup
            ref={popup}
            data-choices=""
            // A finger wants the list, not a keyboard over it.
            initialFocus={(how) =>
              how === "touch" ? popup.current : input.current
            }
            className="float-pop flex max-h-[min(24rem,var(--available-height))] w-72 min-w-(--anchor-width) flex-col overflow-hidden rounded-panel border border-(--panel-edge) bg-raised shadow-raised outline-none"
          >
            <Popover.Title className="sr-only">{title}</Popover.Title>
            <CategoryChoices
              {...choices}
              input={input}
              className="flex-1"
              onPick={(category) => {
                setOpen(false);
                if (category.id !== choices.current) onPick(category);
              }}
              none={
                none && {
                  label: none.label,
                  onPick: () => {
                    setOpen(false);
                    if (choices.current) none.onPick();
                  },
                }
              }
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A category that can be changed where it stands, in a row. */
export function CategoryPicker({
  category,
  of,
  ...choices
}: Omit<ChoiceProps, "current" | "none" | "type"> & {
  type: TxnType;
  category: Category | null;
  /** What it is the category of, for screen readers. */
  of: string;
}) {
  // What it counts as now says what a missing category is called.
  const missing =
    (choices.now ?? choices.type) === "transfer"
      ? "Between accounts"
      : noCategory("regular");
  return (
    <Picking
      {...choices}
      current={category?.id}
      title={`Category of ${of}`}
      trigger={
        <Popover.Trigger
          data-file=""
          aria-label={`${category?.name ?? missing}: change the category of ${of}`}
          className="group/file flex min-h-8 max-w-52 cursor-pointer items-center gap-1 rounded-tag px-1.5 text-small text-ink-2 hover:bg-sunken data-popup-open:bg-sunken"
        >
          <span
            className={cn(
              "truncate",
              !category &&
                missing === noCategory("regular") &&
                "font-medium text-warn",
            )}
          >
            {category?.name ?? missing}
          </span>
          <ChevronDownIcon
            width="14"
            height="14"
            className="shrink-0 text-ink-3 opacity-60 group-hover/file:opacity-100 group-focus-visible/file:opacity-100 group-data-popup-open/file:opacity-100"
          />
        </Popover.Trigger>
      }
    />
  );
}

/** A category in a form, beside `Select` and `TextField`. */
export function CategoryField({
  label,
  hideLabel,
  category,
  placeholder,
  error,
  ...choices
}: Omit<ChoiceProps, "current"> & {
  label: string;
  hideLabel?: boolean;
  category: Category | null;
  /** Said when there is none. */
  placeholder: string;
  /** Why the one chosen can't stay. */
  error?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span
        aria-hidden="true"
        className={cn(
          "text-small font-medium text-ink-2",
          hideLabel && "sr-only",
        )}
      >
        {label}
      </span>
      <Picking
        {...choices}
        current={category?.id}
        title={label}
        trigger={
          <Popover.Trigger
            data-category-field=""
            aria-label={`${label}: ${category?.name ?? placeholder}`}
            className="flex min-h-11 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-control border border-control bg-surface px-3 text-left text-body text-ink md:min-h-10"
          >
            <span className={cn("truncate", !category && "text-ink-3")}>
              {category?.name ?? placeholder}
            </span>
            <ChevronDownIcon className="shrink-0 text-ink-3" />
          </Popover.Trigger>
        }
      />
      {error && <span className="text-small text-over">{error}</span>}
    </div>
  );
}
