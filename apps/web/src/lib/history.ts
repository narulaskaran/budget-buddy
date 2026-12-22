// Whether this page was reached by going back, so a list can return to its
// place instead of starting at the top.
import type { RouterHistory } from "@tanstack/react-router";

let back = false;

export function watchHistory(history: RouterHistory) {
  history.subscribe(({ action }) => {
    back = action.type === "BACK" || action.type === "GO";
  });
}

export const cameBack = () => back;
