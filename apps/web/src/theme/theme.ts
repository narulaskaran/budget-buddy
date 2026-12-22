// Theme choice: system, light or dark. public/theme-init.js applies it before the
// first paint; this keeps it up to date while the app runs.
import { useSyncExternalStore } from "react";

export type ThemeChoice = "system" | "light" | "dark";
export type Theme = "light" | "dark";

const KEY = "bb-theme";
const listeners = new Set<() => void>();
const media = () => window.matchMedia("(prefers-color-scheme: dark)");

export const currentChoice = (): ThemeChoice =>
  (document.documentElement.dataset.themeChoice as ThemeChoice | undefined) ??
  "system";

export const currentTheme = (): Theme =>
  document.documentElement.dataset.theme === "dark" ? "dark" : "light";

function apply(choice: ThemeChoice) {
  const dark = choice === "dark" || (choice === "system" && media().matches);
  const root = document.documentElement;
  root.dataset.themeChoice = choice;
  root.dataset.theme = dark ? "dark" : "light";
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#090f1f" : "#f5f1ea");
  for (const listener of listeners) listener();
}

export function setTheme(choice: ThemeChoice) {
  try {
    if (choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // The choice still applies for this visit.
  }
  apply(choice);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const query = media();
  const follow = () => apply(currentChoice());
  const stored = (event: StorageEvent) => {
    if (event.key === KEY)
      apply(
        event.newValue === "dark" || event.newValue === "light"
          ? event.newValue
          : "system",
      );
  };
  query.addEventListener("change", follow);
  window.addEventListener("storage", stored);
  return () => {
    listeners.delete(listener);
    query.removeEventListener("change", follow);
    window.removeEventListener("storage", stored);
  };
}

export const useTheme = () => useSyncExternalStore(subscribe, currentTheme);
export const useThemeChoice = () =>
  useSyncExternalStore(subscribe, currentChoice);
