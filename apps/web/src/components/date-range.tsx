import { lazy, Suspense } from "react";
import { CalendarIcon, ChevronDownIcon } from "@/components/icons";
import { fullDate, shortDate } from "@/lib/date";
import { presets, type DateRange } from "@/lib/range";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button.tsx";
import { Popover } from "./ui/popover.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

const Calendar = lazy(() => import("./calendar.tsx"));

export function rangeLabel({ from, to }: DateRange): string {
  if (from === to) return fullDate(from);
  return from.slice(0, 4) === to.slice(0, 4)
    ? `${shortDate(from)} – ${fullDate(to)}`
    : `${fullDate(from)} – ${fullDate(to)}`;
}

export function DateRangePicker({
  value,
  today,
  onChange,
}: {
  value: DateRange;
  today: string;
  onChange: (range: DateRange) => void;
}) {
  return (
    <Popover
      title="Choose dates"
      trigger={
        <Button size="sm" className="max-w-full">
          <CalendarIcon width="16" height="16" />
          <span className="tabular truncate">{rangeLabel(value)}</span>
          <ChevronDownIcon width="16" height="16" />
        </Button>
      }
    >
      <div className="flex flex-col gap-3 sm:flex-row">
        <ul
          aria-label="Common ranges"
          className="grid grid-cols-2 content-start gap-1 sm:w-36 sm:grid-cols-1"
        >
          {presets(today).map((preset) => {
            const active =
              preset.range.from === value.from && preset.range.to === value.to;
            return (
              <li key={preset.label}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange(preset.range)}
                  className={cn(
                    "min-h-11 w-full rounded-tag px-3 text-left text-small md:min-h-8",
                    active
                      ? "bg-accent-wash font-semibold text-accent-ink"
                      : "hover:bg-sunken",
                  )}
                >
                  {preset.label}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="min-h-77 min-w-70">
          <Suspense fallback={<Skeleton className="h-77 w-70" />}>
            <Calendar value={value} today={today} onChange={onChange} />
          </Suspense>
        </div>
      </div>
    </Popover>
  );
}
