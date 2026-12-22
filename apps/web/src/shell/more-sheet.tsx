import { Link } from "@tanstack/react-router";
import { Drawer } from "@/components/ui/drawer";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { setTheme, useThemeChoice } from "@/theme/theme";
import type { Screen } from "./nav.ts";
import { themeOptions } from "./theme-menu.tsx";

/** The phone's sheet for every screen without a tab of its own. */
export default function MoreSheet({
  screens,
  open,
  onOpenChange,
}: {
  screens: readonly Screen[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const choice = useThemeChoice();
  return (
    <Drawer title="More" open={open} onOpenChange={onOpenChange}>
      <ul className="-mx-2">
        {screens.map((screen) => {
          const Icon = screen.icon;
          return (
            <li key={screen.to}>
              <Link
                to={screen.to}
                onClick={() => onOpenChange(false)}
                className="group flex min-h-15 items-center gap-4 rounded-control px-2 hover:bg-hover data-[status=active]:bg-accent-wash"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-sunken text-ink-2 group-data-[status=active]:bg-surface group-data-[status=active]:text-accent-ink">
                  <Icon />
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold">{screen.label}</span>
                  <span className="block truncate text-small text-ink-3">
                    {screen.about}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 border-t border-line pt-4">
        <p className="mb-2 text-small text-ink-3">Theme</p>
        <SegmentedControl
          label="Theme"
          value={choice}
          onChange={setTheme}
          options={themeOptions}
          className="flex w-full"
        />
      </div>
    </Drawer>
  );
}
