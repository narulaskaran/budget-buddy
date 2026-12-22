import { useEffect, useRef } from "react";

/** True while the keys belong to a field, a menu or an open overlay. */
export function isBusy(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  return (
    event.defaultPrevented ||
    !!target?.closest(
      'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
    )
  );
}

/** ⌘K or / to search, ? for help, g then a letter to go somewhere. */
export function useShortcuts(handlers: {
  palette: () => void;
  help: () => void;
  go: (key: string) => void;
}) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    let awaiting = 0;
    // The letter after "g" belongs to navigation, whatever has focus: take it
    // before a focused row can read it as an answer.
    const onSecondKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (Date.now() - awaiting >= 1500 || !/^[a-z]$/.test(key)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || isBusy(event))
        return;
      awaiting = 0;
      event.preventDefault();
      event.stopPropagation();
      latest.current.go(key);
    };
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === "k") {
        event.preventDefault();
        latest.current.palette();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || isBusy(event))
        return;
      if (key === "g") {
        awaiting = Date.now();
      } else if (key === "/") {
        event.preventDefault();
        latest.current.palette();
      } else if (event.key === "?") {
        event.preventDefault();
        latest.current.help();
      }
    };
    window.addEventListener("keydown", onSecondKey, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onSecondKey, true);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
}
