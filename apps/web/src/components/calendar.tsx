import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";
import { monthAndYear, parseDate } from "@/lib/date";
import type { DateRange } from "@/lib/range";

// The picker works in local time; go through year, month and day so that no
// timezone can move a date.
const toLocal = (date: string) => {
  const utc = parseDate(date);
  return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
};
const toDate = (local: Date) =>
  `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;

/** Loaded only when the date range opens. */
export default function Calendar({
  value,
  today,
  onChange,
}: {
  value: DateRange;
  today: string;
  onChange: (range: DateRange) => void;
}) {
  return (
    <DayPicker
      className="calendar"
      mode="range"
      weekStartsOn={0}
      defaultMonth={toLocal(value.to)}
      today={toLocal(today)}
      selected={{ from: toLocal(value.from), to: toLocal(value.to) }}
      onSelect={(_, day) => {
        // A click after a full range starts a new one.
        const picked = toDate(day);
        if (value.from === value.to && picked >= value.from)
          onChange({ from: value.from, to: picked });
        else onChange({ from: picked, to: picked });
      }}
      showOutsideDays
      fixedWeeks
      // The name starts with the number on the button, as people would say it.
      labels={{
        labelDayButton: (date, modifiers) =>
          `${date.getDate()} ${monthAndYear(toDate(date))}${modifiers.today ? ", today" : ""}${modifiers.selected ? ", selected" : ""}`,
      }}
    />
  );
}
