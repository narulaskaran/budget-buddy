import { useState } from "react";
import { CalendarIcon, ChevronDownIcon } from "@/components/icons";
import { fullDate, shortDate } from "@/lib/date";
import {
  askedName,
  presets,
  resolveRange,
  type DateRange,
  type RangeInput,
  type RelativeRange,
} from "@/lib/range";
import { usePhone } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button.tsx";
import { Drawer } from "./ui/drawer.tsx";
import { lazyPart } from "./ui/lazy-part.tsx";
import { Popover } from "./ui/popover.tsx";
import { Select, TextField } from "./ui/field.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

const Calendar = lazyPart(() => import("./calendar.tsx"));

export function rangeLabel({ from, to }: DateRange): string {
  if (from === to) return fullDate(from);
  return from.slice(0, 4) === to.slice(0, 4)
    ? `${shortDate(from)} – ${fullDate(to)}`
    : `${fullDate(from)} – ${fullDate(to)}`;
}

/** What a saved range is called: its words if it moves with today. */
export const askedLabel = (range: RangeInput) =>
  "from" in range ? rangeLabel(range) : askedName(range);

const UNTIL = { today: "", last: "full " } as const;
const COUNTED = (["today", "last"] as const).flatMap((until) =>
  (["day", "week", "month", "year"] as const)
    // A day is always a full one.
    .filter((unit) => until === "today" || unit !== "day")
    .map((unit) => ({
      value: `${unit} ${until}`,
      label: `${UNTIL[until]}${unit}s`,
    })),
);
const MOST = { day: 3660, week: 520, month: 600, year: 50 };

/** "Last [6] [full months]", which moves on with the calendar. */
function LastFew({
  asked,
  onAsk,
}: {
  asked?: RelativeRange;
  onAsk: (range: RelativeRange) => void;
}) {
  const [count, setCount] = useState(String(asked?.last ?? 6));
  const [unit, setUnit] = useState(
    asked && (asked.unit !== "day" || asked.until !== "last")
      ? `${asked.unit} ${asked.until === "last" ? "last" : "today"}`
      : "month today",
  );
  const ask = (nextCount: string, nextUnit: string) => {
    setCount(nextCount);
    setUnit(nextUnit);
    const [each, until] = nextUnit.split(" ") as [
      RelativeRange["unit"],
      "today" | "last",
    ];
    const last = Number(nextCount);
    if (/^\d+$/.test(nextCount.trim()) && last >= 1 && last <= MOST[each])
      onAsk({ last, unit: each, until });
  };
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden="true" className="text-small text-ink-2">
        Last
      </span>
      <div className="w-16">
        <TextField
          label="How many"
          hideLabel
          inputMode="numeric"
          value={count}
          onChange={(event) => ask(event.target.value, unit)}
        />
      </div>
      <div className="min-w-0 flex-1">
        <Select
          label="Of what"
          hideLabel
          value={unit}
          onChange={(next) => ask(count, next)}
          options={COUNTED}
        />
      </div>
    </div>
  );
}

export function DateRangePicker({
  value: given,
  unset = "Any time",
  today,
  onChange,
  onAsk,
}: {
  /** None is said as `unset`. */
  value: RangeInput | undefined;
  unset?: string;
  today: string;
  onChange: (range: DateRange) => void;
  /** Present keeps "Last month" as said, for what is saved and read later. */
  onAsk?: (range: RelativeRange) => void;
}) {
  const value = resolveRange(given ?? { from: today, to: today }, today);
  const asked = given && !("from" in given) ? given : undefined;
  // A popover would cover the tab bar and scroll on a phone; a sheet does not.
  const phone = usePhone();
  const trigger = (
    <Button size="sm" className="max-w-full">
      <CalendarIcon width="16" height="16" />
      <span className="tabular truncate">
        {given ? askedLabel(given) : unset}
      </span>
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
          const active = onAsk
            ? !!asked && askedName(asked) === preset.label
            : preset.range.from === value.from && preset.range.to === value.to;
          return (
            <li key={preset.label}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() =>
                  onAsk ? onAsk(preset.asked) : onChange(preset.range)
                }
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
      <div className="grid min-h-77 min-w-70 content-start gap-3 self-center max-md:min-h-86">
        {onAsk && <LastFew asked={asked} onAsk={onAsk} />}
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
