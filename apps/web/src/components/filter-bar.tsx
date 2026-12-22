import { CloseIcon, FilterIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { Menu, MenuItem, SubMenu } from "./ui/menu.tsx";
import { Button } from "./ui/button.tsx";

export interface Filter {
  field: string;
  value: string;
  /** NOT: everything except this. */
  negated: boolean;
}

export interface FilterField {
  field: string;
  label: string;
  options: string[];
}

/** Filters as sentences: "Category is Dining", "Account is not Cash". */
export function FilterBar({
  fields,
  filters,
  onChange,
}: {
  fields: FilterField[];
  filters: Filter[];
  onChange: (filters: Filter[]) => void;
}) {
  const same = (a: Filter, b: { field: string; value: string }) =>
    a.field === b.field && a.value === b.value;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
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
            {field.options.map((value) => (
              <MenuItem
                key={value}
                onSelect={() => {
                  const next = { field: field.field, value, negated: false };
                  if (!filters.some((filter) => same(filter, next)))
                    onChange([...filters, next]);
                }}
              >
                {value}
              </MenuItem>
            ))}
          </SubMenu>
        ))}
      </Menu>
      {filters.map((filter) => {
        const label =
          fields.find((f) => f.field === filter.field)?.label ?? filter.field;
        return (
          <span
            key={`${filter.field}:${filter.value}`}
            role="group"
            aria-label={`${label} ${filter.negated ? "is not" : "is"} ${filter.value}`}
            className={cn(
              "inline-flex max-w-full items-center rounded-control border bg-surface text-small",
              filter.negated
                ? "border-dashed border-ink-3"
                : "border-line-strong",
            )}
          >
            <span className="shrink-0 pl-3 text-ink-3">{label}</span>
            <button
              type="button"
              title="Switch between is and is not"
              onClick={() =>
                onChange(
                  filters.map((other) =>
                    same(other, filter)
                      ? { ...other, negated: !other.negated }
                      : other,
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
            <span className="min-w-0 truncate font-medium">{filter.value}</span>
            <button
              type="button"
              aria-label={`Remove filter: ${label} ${filter.value}`}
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
