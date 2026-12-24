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
  const theme = dark ? "dark" : "light";
  // Everything changes at once: a hundred colours easing in would repaint the
  // page for every frame of it. Transitions come back after the next paint.
  if (root.dataset.theme !== theme) {
    root.dataset.switching = "";
    requestAnimationFrame(() =>
      requestAnimationFrame(() => delete root.dataset.switching),
    );
  }
  root.dataset.themeChoice = choice;
  root.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#090a0c" : "#ffffff");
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

/**
 * The device and other tabs are followed once, however many parts of the page
 * read the theme.
 */
let unfollow: (() => void) | undefined;
function follow() {
  const query = media();
  const system = () => apply(currentChoice());
  const stored = (event: StorageEvent) => {
    if (event.key === KEY)
      apply(
        event.newValue === "dark" || event.newValue === "light"
          ? event.newValue
          : "system",
      );
  };
  query.addEventListener("change", system);
  window.addEventListener("storage", stored);
  return () => {
    query.removeEventListener("change", system);
    window.removeEventListener("storage", stored);
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  unfollow ??= follow();
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    unfollow?.();
    unfollow = undefined;
  };
}

export const useTheme = () => useSyncExternalStore(subscribe, currentTheme);
export const useThemeChoice = () =>
  useSyncExternalStore(subscribe, currentChoice);
