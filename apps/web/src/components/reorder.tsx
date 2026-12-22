import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export type Entry = { id: string; name: string };

/**
 * A list put in order by dragging a handle, or by the arrow keys while it has
 * focus. Pointer events, so it works with a finger too.
 */
export function Reorder({
  label,
  entries,
  onOrder,
  children,
}: {
  label: string;
  entries: Entry[];
  onOrder: (ids: string[]) => void;
  /** What a row shows after its handle. Its name, unless said otherwise. */
  children?: (entry: Entry) => ReactNode;
}) {
  const [drag, setDrag] = useState<{ id: string; ids: string[] }>();
  const [said, say] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const focus = useRef<string>(undefined);
  // The order last asked for, until the list given catches up: a second key
  // press may come before it does.
  const given = entries.map((e) => e.id);
  const [asked, ask] = useState<{ from: string; ids: string[] }>();
  if (asked && asked.from !== given.join()) ask(undefined);
  const current = asked?.from === given.join() ? asked.ids : given;
  const ids = drag?.ids ?? current;
  const order = ids.join();
  const byId = new Map(entries.map((e) => [e.id, e]));

  // Moving a row in the page can drop focus from its handle, so put it back
  // once the new order is on screen.
  useLayoutEffect(() => {
    if (focus.current)
      list.current
        ?.querySelector<HTMLElement>(`[data-handle="${focus.current}"]`)
        ?.focus();
    focus.current = undefined;
  }, [order]);

  const moved = (from: string[], id: string, to: number) => {
    const next = from.filter((x) => x !== id);
    next.splice(to, 0, id);
    return next;
  };
  const commit = (id: string, next: string[]) => {
    if (next.join() === current.join()) return;
    ask({ from: given.join(), ids: next });
    focus.current = id;
    say(
      `${byId.get(id)!.name} is now ${next.indexOf(id) + 1} of ${next.length}.`,
    );
    onOrder(next);
  };

  return (
    <>
      <ol ref={list} aria-label={label} className="grid">
        {ids.map((id) => {
          const entry = byId.get(id);
          if (!entry) return null;
          return (
            <li
              key={id}
              data-row-id={id}
              className={`flex min-h-11 items-center gap-2 border-b border-line last:border-0 ${drag?.id === id ? "bg-hover" : ""}`}
            >
              <button
                type="button"
                data-handle={id}
                // Or dragging down would swipe the drawer away.
                data-base-ui-swipe-ignore=""
                aria-label={`Move ${entry.name}. Arrow keys move it up or down.`}
                className="flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-control text-ink-3 hover:bg-sunken md:size-9"
                onKeyDown={(event) => {
                  const step =
                    event.key === "ArrowUp"
                      ? -1
                      : event.key === "ArrowDown"
                        ? 1
                        : 0;
                  if (!step) return;
                  event.preventDefault();
                  const to = ids.indexOf(id) + step;
                  if (to >= 0 && to < ids.length)
                    commit(id, moved(ids, id, to));
                }}
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setDrag({ id, ids });
                }}
                onPointerMove={(event) => {
                  if (!drag) return;
                  // It goes below every row whose middle the pointer has passed,
                  // so rows of different heights don't swap back and forth.
                  const to = [
                    ...list.current!.querySelectorAll<HTMLElement>("li"),
                  ].filter((row) => {
                    if (row.dataset.rowId === drag.id) return false;
                    const box = row.getBoundingClientRect();
                    return event.clientY > (box.top + box.bottom) / 2;
                  }).length;
                  if (drag.ids[to] !== drag.id)
                    setDrag({
                      id: drag.id,
                      ids: moved(drag.ids, drag.id, to),
                    });
                }}
                onPointerUp={() => {
                  if (drag) commit(drag.id, drag.ids);
                  setDrag(undefined);
                }}
                onPointerCancel={() => setDrag(undefined)}
              >
                <span aria-hidden="true">⠿</span>
              </button>
              {children?.(entry) ?? (
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
              )}
            </li>
          );
        })}
      </ol>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </>
  );
}
