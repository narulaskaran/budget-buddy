import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { Field } from "@base-ui/react/field";
import { Select as BaseSelect } from "@base-ui/react/select";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import type { ComponentProps, ReactNode } from "react";
import { useState } from "react";
import { CheckIcon, ChevronDownIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { itemClass, popupClass } from "./menu.tsx";

const control =
  "min-h-11 w-full min-w-0 rounded-control border border-control bg-surface px-3 text-body text-ink md:min-h-10";

export function TextField({
  label,
  hint,
  error,
  prefix,
  className,
  ...props
}: Omit<ComponentProps<"input">, "prefix"> & {
  label: string;
  hint?: string;
  error?: string;
  prefix?: string;
}) {
  return (
    <Field.Root invalid={!!error} className="flex min-w-0 flex-col gap-1">
      <Field.Label className="text-small font-medium text-ink-2">
        {label}
      </Field.Label>
      <span className="relative flex">
        {prefix && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-3"
          >
            {prefix}
          </span>
        )}
        <Field.Control
          className={cn(
            control,
            "placeholder:text-ink-3 data-invalid:border-over",
            prefix && "pl-7",
            className,
          )}
          {...props}
        />
      </span>
      {error ? (
        <Field.Error match className="text-small text-over">
          {error}
        </Field.Error>
      ) : (
        hint && (
          <Field.Description className="text-small text-ink-3">
            {hint}
          </Field.Description>
        )
      )}
    </Field.Root>
  );
}

/** "1,234.5" to 123450 cents, without floating point. Null when not money. */
export function parseCents(text: string): number | null {
  const match = /^(\d{1,3}(?:,\d{3})*|\d+)?(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!match || (match[1] === undefined && !match[2])) return null;
  const cents =
    Number((match[1] ?? "0").replaceAll(",", "")) * 100 +
    Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function MoneyField({
  label,
  hint,
  defaultCents,
  onCents,
}: {
  label: string;
  hint?: string;
  defaultCents?: number;
  onCents?: (cents: number | null) => void;
}) {
  const [text, setText] = useState(
    defaultCents === undefined ? "" : (defaultCents / 100).toFixed(2),
  );
  const invalid = text !== "" && parseCents(text) === null;
  return (
    <TextField
      label={label}
      hint={hint}
      prefix="$"
      inputMode="decimal"
      className="tabular"
      value={text}
      error={invalid ? "Enter an amount like 250 or 19.99" : undefined}
      onChange={(event) => {
        setText(event.target.value);
        onCents?.(parseCents(event.target.value));
      }}
    />
  );
}

export function Select<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <BaseSelect.Root
        value={value}
        onValueChange={(next) => next !== null && onChange(next)}
        items={options}
      >
        <BaseSelect.Label className="text-small font-medium text-ink-2">
          {label}
        </BaseSelect.Label>
        <BaseSelect.Trigger
          className={cn(
            control,
            "flex cursor-pointer items-center justify-between gap-2 text-left",
          )}
        >
          <BaseSelect.Value className="truncate" />
          <ChevronDownIcon className="shrink-0 text-ink-3" />
        </BaseSelect.Trigger>
        <BaseSelect.Portal>
          <BaseSelect.Positioner
            sideOffset={6}
            alignItemWithTrigger={false}
            className="z-60"
          >
            <BaseSelect.Popup
              className={cn(popupClass, "min-w-(--anchor-width)")}
            >
              {options.map((option) => (
                <BaseSelect.Item
                  key={option.value}
                  value={option.value}
                  className={itemClass}
                >
                  <BaseSelect.ItemText className="flex-1">
                    {option.label}
                  </BaseSelect.ItemText>
                  <span className="size-5 text-accent-ink">
                    <BaseSelect.ItemIndicator>
                      <CheckIcon />
                    </BaseSelect.ItemIndicator>
                  </span>
                </BaseSelect.Item>
              ))}
            </BaseSelect.Popup>
          </BaseSelect.Positioner>
        </BaseSelect.Portal>
      </BaseSelect.Root>
    </div>
  );
}

export function Switch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4">
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        {hint && <span className="block text-small text-ink-3">{hint}</span>}
      </span>
      <BaseSwitch.Root
        checked={checked}
        onCheckedChange={onChange}
        className="relative h-6 w-10 shrink-0 rounded-full border border-control bg-sunken transition-colors duration-(--dur-base) data-checked:border-accent-ink data-checked:bg-accent"
      >
        <BaseSwitch.Thumb className="absolute top-0.5 left-0.5 size-4.5 rounded-full bg-control transition-transform duration-(--dur-base) ease-(--ease) data-checked:translate-x-4 data-checked:bg-on-accent" />
      </BaseSwitch.Root>
    </label>
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 md:min-h-9">
      <BaseCheckbox.Root
        checked={checked}
        onCheckedChange={onChange}
        className="flex size-5 shrink-0 items-center justify-center rounded-tag border border-control bg-surface transition-colors data-checked:border-accent-ink data-checked:bg-accent"
      >
        <BaseCheckbox.Indicator className="text-on-accent">
          <CheckIcon className="tick size-4" strokeWidth="2.6" />
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      <span className="min-w-0">{label}</span>
    </label>
  );
}

export function SegmentedControl<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; icon?: ReactNode }[];
  className?: string;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      value={[value]}
      onValueChange={(next) => next[0] && onChange(next[0] as T)}
      className={cn(
        "inline-flex max-w-full gap-1 rounded-control bg-sunken p-1",
        className,
      )}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          className="flex min-h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-[7px] px-3 text-small font-medium whitespace-nowrap text-ink-2 transition-colors duration-(--dur-fast) hover:text-ink data-pressed:bg-surface data-pressed:text-ink data-pressed:shadow-panel md:min-h-8 dark:data-pressed:bg-raised"
        >
          {option.icon}
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
