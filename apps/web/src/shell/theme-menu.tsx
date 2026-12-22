import { MoonIcon, SunIcon, SystemIcon } from "@/components/icons";
import { Menu, MenuRadioGroup } from "@/components/ui/menu";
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

export function ThemeMenu({ trigger }: { trigger: ReactElement }) {
  const choice = useThemeChoice();
  return (
    <Menu trigger={trigger} align="start">
      <MenuRadioGroup
        label="Theme"
        value={choice}
        onChange={setTheme}
        options={themeOptions.map((o) => ({ ...o, icon: icons[o.value] }))}
      />
    </Menu>
  );
}
