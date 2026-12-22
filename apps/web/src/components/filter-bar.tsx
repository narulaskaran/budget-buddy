import { CloseIcon, FilterIcon, SearchIcon } from "@/components/icons";
import { addFilter } from "@/lib/address";
import { cn } from "@/lib/utils";
import type { Category } from "@/types";
import { CategoryMark } from "./category.tsx";
import { Menu, MenuItem, SubMenu } from "./ui/menu.tsx";
import { Button } from "./ui/button.tsx";

export interface Filter {
  field: string;
  /** The option's id, never its label: two things may share a name. */
  value: string;
  /** NOT: everything except this. */
  negated: boolean;
}

export interface FilterOption {
  id: string;
  label: string;
  /** Shows the category's mark beside the name, in the menu and the filter. */
  category?: Category;
}

export interface FilterField {
  field: string;
  label: string;
  options: FilterOption[];
  /** A value the list of options can't hold, such as a range of dates. */
  custom?: { label: string; onSelect: (current?: Filter) => void };
  /** Names a value that is not among the options. */
  describe?: (value: string) => string | undefined;
  /** Only supports "is not", so it cannot be switched to "is". */
  negatedOnly?: boolean;
}

export interface FilterSearch {
  value: string;
  onChange: (value: string) => void;
  /** Names the field and fills it when empty: "Search transactions". */
  label: string;
}

/**
 * A search field, then filters as sentences: "Category is Dining", "Account is
 * not Cash".
 */
export function FilterBar({
  fields,
  filters,
  onChange,
  search,
}: {
  fields: FilterField[];
  filters: Filter[];
  onChange: (filters: Filter[]) => void;
  search?: FilterSearch;
}) {
  const same = (a: Filter, b: Filter) =>
    a.field === b.field && a.value === b.value && a.negated === b.negated;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {search && (
        <label className="relative flex w-full sm:w-64">
          <span className="sr-only">{search.label}</span>
          <SearchIcon
            width="16"
            height="16"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"
          />
          <input
            type="search"
            value={search.value}
            onChange={(event) => search.onChange(event.target.value)}
            placeholder={search.label}
            className="min-h-11 w-full min-w-0 rounded-control border border-control bg-surface pr-3 pl-9 text-body text-ink placeholder:text-ink-3 md:min-h-8"
          />
        </label>
      )}
      <Menu
        trigger={
          <Button size="sm">
            <FilterIcon width="16" height="16" />
            Filter
          </Button>
        }
      >
        {fields.map((field) => (
          <SubMenu key={field.field} label={field.label}>
            <Options
              field={field}
              onPick={(value) =>
                onChange(
                  addFilter(filters, {
                    field: field.field,
                    value,
                    negated: false,
                  }),
                )
              }
            />
          </SubMenu>
        ))}
      </Menu>
      {filters.map((filter) => {
        const field = fields.find((f) => f.field === filter.field);
        const label = field?.label ?? filter.field;
        const option = field?.options.find((o) => o.id === filter.value);
        // A filter can outlive what it names, such as a deleted category.
        const name =
          option?.label ??
          field?.describe?.(filter.value) ??
          "something removed";
        return (
          <span
            key={`${filter.field}:${filter.negated ? "not" : "is"}:${filter.value}`}
            role="group"
            aria-label={`${label} ${filter.negated ? "is not" : "is"} ${name}`}
            className={cn(
              "inline-flex max-w-full items-center rounded-control border bg-surface text-small",
              filter.negated
                ? "border-dashed border-ink-3"
                : "border-line-strong",
            )}
          >
            <span className="shrink-0 pl-3 text-ink-3">{label}</span>
            {field?.negatedOnly ? (
              <span className="mx-1.5 shrink-0 rounded-tag px-1.5 font-semibold text-accent-ink md:bg-accent-wash">
                is not
              </span>
            ) : (
              <button
                type="button"
                title="Switch between is and is not"
                onClick={() =>
                  onChange(
                    addFilter(
                      filters,
                      { ...filter, negated: !filter.negated },
                      filter,
                    ),
                  )
                }
                className={cn(
                  "mx-1.5 min-h-11 min-w-9 shrink-0 rounded-tag px-1.5 font-semibold md:min-h-6",
                  filter.negated
                    ? "text-accent-ink md:bg-accent-wash"
                    : "text-ink-2 hover:bg-sunken",
                )}
              >
                {filter.negated ? "is not" : "is"}
                <span className="sr-only">
                  , switch to {filter.negated ? "is" : "is not"}
                </span>
              </button>
            )}
            {option?.category && (
              <CategoryMark
                category={option.category}
                size="sm"
                className="mr-1.5 size-6"
              />
            )}
            {field ? (
              <Menu
                trigger={
                  <button
                    type="button"
                    title={`Change ${label.toLowerCase()}`}
                    className="min-h-11 min-w-0 truncate rounded-tag font-medium hover:underline md:min-h-6"
                  >
                    {name}
                  </button>
                }
              >
                <Options
                  field={field}
                  current={filter}
                  onPick={(value) =>
                    onChange(addFilter(filters, { ...filter, value }, filter))
                  }
                />
              </Menu>
            ) : (
              <span className="min-w-0 truncate font-medium">{name}</span>
            )}
            <button
              type="button"
              aria-label={`Remove filter: ${label} ${filter.negated ? "is not" : "is"} ${name}`}
              onClick={() =>
                onChange(filters.filter((other) => !same(other, filter)))
              }
              className="ml-1 flex size-11 shrink-0 items-center justify-center rounded-control text-ink-3 hover:text-ink md:size-8"
            >
              <CloseIcon width="14" height="14" />
            </button>
          </span>
        );
      })}
      {filters.length > 1 && (
        <Button variant="quiet" size="sm" onClick={() => onChange([])}>
          Clear all
        </Button>
      )}
    </div>
  );
}

/** A field's choices, with its own way of typing one if it has it. */
function Options({
  field,
  current,
  onPick,
}: {
  field: FilterField;
  current?: Filter;
  onPick: (value: string) => void;
}) {
  return (
    <>
      {field.options.map((option) => (
        <MenuItem
          key={option.id}
          label={option.label}
          onSelect={() => onPick(option.id)}
        >
          {option.category && (
            <CategoryMark category={option.category} size="sm" />
          )}
          {option.label}
        </MenuItem>
      ))}
      {field.custom && (
        <MenuItem onSelect={() => field.custom!.onSelect(current)}>
          {field.custom.label}
        </MenuItem>
      )}
    </>
  );
}
