// The widgets side by side. A handle moves one by drag or arrow keys, and its
// edge makes it wider or narrower the same two ways.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useHold } from "@/lib/use-hold";
import { cn } from "@/lib/utils";
import { keyOf } from "./data.ts";
import {
  fullRows,
  moved,
  sizeAt,
  sizeBeside,
  sizeName,
  type Size,
  type Widget,
} from "./words.ts";

const SPANS: Record<Size, string> = {
  small: "xl:col-span-2",
  medium: "xl:col-span-3",
  large: "xl:col-span-4",
  full: "xl:col-span-6",
};
/** How near an edge of the window a drag scrolls it. */
const EDGE = 90;
const GLIDE = { duration: 200, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
const stillness = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

type Point = { x: number; y: number };
type Drag = {
  id: string;
  widgets: Widget[];
  /** Where on the card it was taken hold of. */
  grip: Point;
};

type Sizing = { widgets: Widget[]; x: number; width: number };

const written = (widgets: readonly Widget[]) =>
  widgets.map((w) => `${w.id} ${w.viewId} ${w.size}`).join();

export function Board({
  widgets: given,
  nameOf,
  onArrange,
  children,
}: {
  widgets: Widget[];
  nameOf: (widget: Widget) => string;
  onArrange: (widgets: Widget[], what: "moved" | "sized", id: string) => void;
  /** The card, with a place for its handle. */
  children: (widget: Widget, handle: ReactNode) => ReactNode;
}) {
  const [drag, setDrag] = useState<Drag>();
  const [sizing, setSizing] = useState<Sizing>();
  const [said, say] = useState("");
  // The order last asked for, until the one given catches up: a second key
  // press may come before it does.
  const from = written(given);
  const [asked, ask] = useState<{ from: string; widgets: Widget[] }>();
  if (asked && asked.from !== from) ask(undefined);
  const current = asked?.from === from ? asked.widgets : given;
  const widgets = drag?.widgets ?? sizing?.widgets ?? current;
  const wide = fullRows(widgets);
  const layout = written(widgets);

  const board = useRef<HTMLUListElement>(null);
  const pointer = useRef<Point>({ x: 0, y: 0 });
  const places = useRef(new Map<string, Point>());
  const focus = useRef<string>(undefined);
  const cards = () => [
    ...board.current!.querySelectorAll<HTMLElement>(":scope > li"),
  ];

  /** Keeps the card in hand under the pointer, wherever its place now is. */
  const follow = (id: string, grip: Point) => {
    const card = cards().find((li) => li.dataset.widget === id);
    if (!card) return;
    const box = board.current!.getBoundingClientRect();
    card.style.transform = `translate(${pointer.current.x - grip.x - box.left - card.offsetLeft}px, ${pointer.current.y - grip.y - box.top - card.offsetTop}px)`;
  };

  // Cards glide to their new places rather than jump.
  useLayoutEffect(() => {
    const still = stillness();
    const next = new Map<string, Point>();
    for (const card of cards()) {
      const id = card.dataset.widget!;
      const place = { x: card.offsetLeft, y: card.offsetTop };
      next.set(id, place);
      const old = places.current.get(id);
      if (still || !old || id === drag?.id) continue;
      if (old.x === place.x && old.y === place.y) continue;
      card.animate(
        [
          {
            transform: `translate(${old.x - place.x}px, ${old.y - place.y}px)`,
          },
          { transform: "none" },
        ],
        GLIDE,
      );
    }
    places.current = next;
    if (drag) follow(drag.id, drag.grip);
    if (focus.current)
      board.current
        ?.querySelector<HTMLElement>(`[data-grip="${focus.current}"]`)
        ?.focus();
    focus.current = undefined;
    // Only a new layout moves cards; the drag is read as it is at the time.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  const commit = (next: Widget[], what: "moved" | "sized", id: string) => {
    if (written(next) === written(current)) return;
    ask({ from, widgets: next });
    const widget = next.find((w) => w.id === id)!;
    say(
      what === "moved"
        ? `${nameOf(widget)} is now ${next.indexOf(widget) + 1} of ${next.length}.`
        : `${nameOf(widget)} is now ${sizeName(widget.size)}.`,
    );
    onArrange(next, what, id);
  };

  // While a card is in hand: once a frame, so that holding it at the edge of
  // the window keeps scrolling.
  const held = drag?.id;
  const latest = useRef(drag);
  latest.current = drag;
  useEffect(() => {
    if (!held) return;
    let frame = 0;
    let over: string | undefined;
    const step = () => {
      frame = requestAnimationFrame(step);
      const now = latest.current;
      if (!now || !board.current) return;
      const { x, y } = pointer.current;
      if (y < EDGE) scrollBy(0, (y - EDGE) / 5);
      else if (y > innerHeight - EDGE)
        scrollBy(0, (y - innerHeight + EDGE) / 5);
      follow(now.id, now.grip);
      const box = board.current.getBoundingClientRect();
      const [left, top] = [x - box.left, y - box.top];
      const under = cards().find(
        (li) =>
          left >= li.offsetLeft &&
          left < li.offsetLeft + li.offsetWidth &&
          top >= li.offsetTop &&
          top < li.offsetTop + li.offsetHeight,
      )?.dataset.widget;
      // Cards differ in size, so the one just passed may still be under the
      // pointer: it counts again only once the pointer has left it.
      if (under === over) return;
      over = under;
      if (!under || under === now.id) return;
      const to = now.widgets.findIndex((w) => w.id === under);
      setDrag({ ...now, widgets: moved(now.widgets, now.id, to) });
    };
    frame = requestAnimationFrame(step);
    const letGo = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setDrag(undefined);
    };
    addEventListener("keydown", letGo);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("keydown", letGo);
    };
  }, [held]);

  useHold(!!drag, {
    move: (event) => {
      pointer.current = { x: event.clientX, y: event.clientY };
    },
    end: (kept) => {
      if (kept && drag) {
        focus.current = drag.id;
        commit(drag.widgets, "moved", drag.id);
      }
      setDrag(undefined);
    },
  });

  const drop = (id: string) => {
    const card = cards().find((li) => li.dataset.widget === id);
    if (!card) return;
    const from = card.style.transform;
    card.style.transform = "";
    if (from && !stillness())
      card.animate([{ transform: from }, { transform: "none" }], GLIDE);
  };
  // Let go, or taken back with Escape: the card goes home either way.
  const wasHeld = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (!held && wasHeld.current) drop(wasHeld.current);
    wasHeld.current = held;
  }, [held]);

  const handle = (widget: Widget) => (
    <button
      type="button"
      data-grip={widget.id}
      aria-label={`Move ${nameOf(widget)}. Arrow keys move it earlier or later.`}
      className="-ml-2 flex size-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-control text-ink-3 hover:bg-sunken active:cursor-grabbing max-md:hidden"
      onKeyDown={(event: KeyboardEvent) => {
        const step = ["ArrowUp", "ArrowLeft"].includes(event.key)
          ? -1
          : ["ArrowDown", "ArrowRight"].includes(event.key)
            ? 1
            : 0;
        if (!step || drag) return;
        event.preventDefault();
        const to = widgets.indexOf(widget) + step;
        if (to < 0 || to >= widgets.length) return;
        focus.current = widget.id;
        commit(moved(widgets, widget.id, to), "moved", widget.id);
      }}
      onPointerDown={(event: PointerEvent) => {
        if (event.button) return;
        event.preventDefault();
        const card = event.currentTarget.closest("li")!;
        const box = card.getBoundingClientRect();
        pointer.current = { x: event.clientX, y: event.clientY };
        setDrag({
          id: widget.id,
          widgets: current,
          grip: { x: event.clientX - box.left, y: event.clientY - box.top },
        });
      }}
    >
      <span aria-hidden="true">⠿</span>
    </button>
  );

  const resized = (widget: Widget, size: Size) =>
    current.map((w) => (w.id === widget.id ? { ...w, size } : w));
  const edge = (widget: Widget) => (
    <button
      type="button"
      aria-label={`Width of ${nameOf(widget)}: ${sizeName(widget.size)}. Left and right arrow keys change it.`}
      className="group absolute inset-y-6 -right-3 flex w-6 cursor-ew-resize touch-none items-center justify-center rounded-control max-md:hidden"
      onKeyDown={(event) => {
        const step =
          event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
        if (!step) return;
        event.preventDefault();
        commit(
          resized(widget, sizeBeside(widget.size, step)),
          "sized",
          widget.id,
        );
      }}
      onPointerDown={(event) => {
        if (event.button) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const card = event.currentTarget.closest("li")!;
        setSizing({
          widgets: current,
          x: event.clientX,
          width: card.offsetWidth,
        });
      }}
      onPointerMove={(event) => {
        if (!sizing) return;
        // Twice as far as the pointer goes: a card at the right of the window
        // has little room beside it.
        const width = sizing.width + 2 * (event.clientX - sizing.x);
        const size = sizeAt(width / board.current!.offsetWidth);
        if (size !== widget.size)
          setSizing({ ...sizing, widgets: resized(widget, size) });
      }}
      onPointerUp={() => {
        if (sizing) commit(sizing.widgets, "sized", widget.id);
        setSizing(undefined);
      }}
      onPointerCancel={() => setSizing(undefined)}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-10 w-1 rounded-full bg-line-strong opacity-0 transition-opacity duration-(--dur-fast) group-hover:opacity-100 group-focus-visible:opacity-100",
          sizing && "bg-accent opacity-100",
        )}
      />
    </button>
  );

  return (
    <>
      <ul
        ref={board}
        aria-label="Views on this dashboard"
        className={cn(
          "relative grid grid-cols-1 gap-4 md:grid-cols-6 md:gap-5",
          (drag || sizing) && "select-none",
        )}
      >
        {widgets.map((widget) => (
          <li
            key={keyOf(widget.id)}
            data-widget={widget.id}
            data-size={widget.size}
            className={cn(
              "relative min-w-0",
              wide.has(widget.id) ? "md:col-span-6" : "md:col-span-3",
              SPANS[widget.size],
              drag?.id === widget.id && "z-20 self-start opacity-90",
            )}
          >
            {children(widget, handle(widget))}
            {edge(widget)}
          </li>
        ))}
      </ul>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </>
  );
}
