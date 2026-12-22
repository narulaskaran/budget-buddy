import { CalendarIcon, ChevronDownIcon } from "@/components/icons";
import { fullDate, shortDate } from "@/lib/date";
import { presets, type DateRange } from "@/lib/range";
import { usePhone } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button.tsx";
import { Drawer } from "./ui/drawer.tsx";
import { lazyPart } from "./ui/lazy-part.tsx";
import { Popover } from "./ui/popover.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

const Calendar = lazyPart(() => import("./calendar.tsx"));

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
  // A popover would cover the tab bar and scroll on a phone; a sheet does not.
  const phone = usePhone();
  const trigger = (
    <Button size="sm" className="max-w-full">
      <CalendarIcon width="16" height="16" />
      <span className="tabular truncate">{rangeLabel(value)}</span>
      <ChevronDownIcon width="16" height="16" />
    </Button>
  );
  const body = (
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
      <div className="min-h-77 min-w-70 self-center max-md:min-h-86">
        <Calendar.Part
          value={value}
          today={today}
          onChange={onChange}
          loading={<Skeleton className="h-77 w-70" />}
          failed={(retry) => (
            <div role="alert" className="flex w-70 flex-col items-start gap-3">
              <p className="text-small text-ink-2">
                Couldn’t load the calendar. The ranges still work.
              </p>
              <Button size="sm" onClick={retry}>
                Try again
              </Button>
            </div>
          )}
        />
      </div>
    </div>
  );
  return phone ? (
    <Drawer title="Choose dates" trigger={trigger}>
      {body}
    </Drawer>
  ) : (
    <Popover title="Choose dates" trigger={trigger}>
      {body}
    </Popover>
  );
}
