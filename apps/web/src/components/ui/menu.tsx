import { Menu as Base } from "@base-ui/react/menu";
import type { ReactElement, ReactNode } from "react";
import { CheckIcon, ChevronRightIcon } from "@/components/icons";

export const popupClass =
  "float-pop max-h-(--available-height) overflow-y-auto min-w-48 max-w-[calc(100vw-1.5rem)] rounded-control border border-(--panel-edge) bg-raised p-1 text-body shadow-raised outline-none";
export const itemClass =
  "flex min-h-11 cursor-default items-center gap-3 rounded-tag px-3 text-ink outline-none select-none data-highlighted:bg-sunken md:min-h-9";

export function Menu({
  trigger,
  children,
  align = "start",
}: {
  trigger: ReactElement;
  children: ReactNode;
  align?: "start" | "center" | "end";
}) {
  return (
    <Base.Root>
      <Base.Trigger render={trigger} />
      <Base.Portal>
        <Base.Positioner sideOffset={6} align={align} className="z-60">
          <Base.Popup className={popupClass}>{children}</Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

export function MenuItem({
  children,
  onSelect,
  label,
}: {
  children: ReactNode;
  onSelect?: () => void;
  /** What typing matches, when the item holds more than its name. */
  label?: string;
}) {
  return (
    <Base.Item className={itemClass} onClick={onSelect} label={label}>
      {children}
    </Base.Item>
  );
}

export function MenuRadioGroup<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; icon?: ReactNode }[];
}) {
  return (
    <Base.RadioGroup value={value} onValueChange={onChange}>
      <Base.Group>
        <Base.GroupLabel className="px-3 pt-2 pb-1 text-micro text-ink-3">
          {label}
        </Base.GroupLabel>
        {options.map((option) => (
          <Base.RadioItem
            key={option.value}
            value={option.value}
            closeOnClick
            className={itemClass}
          >
            {option.icon}
            <span className="flex-1">{option.label}</span>
            <span className="size-5 text-accent-ink">
              <Base.RadioItemIndicator>
                <CheckIcon />
              </Base.RadioItemIndicator>
            </span>
          </Base.RadioItem>
        ))}
      </Base.Group>
    </Base.RadioGroup>
  );
}

export function SubMenu({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Base.SubmenuRoot>
      <Base.SubmenuTrigger className={itemClass}>
        <span className="flex-1">{label}</span>
        <ChevronRightIcon className="text-ink-3" />
      </Base.SubmenuTrigger>
      <Base.Portal>
        <Base.Positioner sideOffset={4} alignOffset={-4} className="z-60">
          <Base.Popup className={popupClass}>{children}</Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.SubmenuRoot>
  );
}
