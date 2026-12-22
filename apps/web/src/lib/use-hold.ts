import { useEffect, useRef } from "react";

/**
 * Follows a pointer that took hold of something, until it lets go. Listens to
 * the window: what is held is put elsewhere in the page as it moves, and the
 * browser stops sending an element its pointer when that happens.
 */
export function useHold(
  held: boolean,
  on: {
    move: (event: PointerEvent) => void;
    /** Let go here, or taken back. */
    end: (kept: boolean) => void;
  },
) {
  const latest = useRef(on);
  latest.current = on;
  useEffect(() => {
    if (!held) return;
    const move = (event: PointerEvent) => latest.current.move(event);
    const up = () => latest.current.end(true);
    const cancel = () => latest.current.end(false);
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
    return () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
    };
  }, [held]);
}
