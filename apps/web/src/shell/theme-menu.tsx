import { MoonIcon, SunIcon, SystemIcon } from "@/components/icons";
import { Popover } from "@/components/ui/popover";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type { ReactElement } from "react";
import {
  setTheme,
  useTheme,
  useThemeChoice,
  type ThemeChoice,
} from "@/theme/theme";

export const themeOptions: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const icons = {
  system: <SystemIcon />,
  light: <SunIcon />,
  dark: <MoonIcon />,
};

export function ThemeIcon() {
  return useTheme() === "dark" ? <MoonIcon /> : <SunIcon />;
}

export function ThemeSelector() {
  const choice = useThemeChoice();
  return (
    <SegmentedControl
      className="flex w-full sm:w-fit"
      label="Theme"
      value={choice}
      onChange={setTheme}
      options={themeOptions.map((o) => ({ ...o, icon: icons[o.value] }))}
    />
  );
}

export function ThemeMenu({ trigger }: { trigger: ReactElement }) {
  return (
    <Popover title="Theme" trigger={trigger}>
      <ThemeSelector />
    </Popover>
  );
}
