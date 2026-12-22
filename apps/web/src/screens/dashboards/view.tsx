// How a dashboard looks: its name and dates, the others beside it, and a card
// for each view that stands or falls on its own.
import { CatchBoundary, Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import type { ChartDrawing } from "@/charts/chart";
import { askedLabel, DateRangePicker } from "@/components/date-range";
import { MoreIcon, PlusIcon } from "@/components/icons";
import { Reorder } from "@/components/reorder";
import { Button, buttonClass, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Drawer } from "@/components/ui/drawer";
import { TextField } from "@/components/ui/field";
import { Menu, MenuItem, MenuRadioGroup } from "@/components/ui/menu";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import type { RangeInput } from "@/lib/range";
import { usePhone } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { DashboardsArt } from "@/shell/art";
import { PageHeader } from "@/shell/page-header";
import type { Status } from "../shared";
import type { Shown } from "../views/data.ts";
import { ViewChart } from "../views/view-chart.tsx";
import { missingText, Total } from "../views/view.tsx";
import { describe, type SavedView } from "../views/words.ts";
import { Board } from "./board.tsx";
import {
  SIZES,
  writeDates,
  type Dashboard,
  type Size,
  type Widget,
} from "./words.ts";

const HEIGHT = 240;

/** As tall as the answer is likely to be, so that little moves as it comes. */
function Waiting({ view }: { view: Pick<SavedView, "show" | "query"> }) {
  const { show, query } = view;
  const named = query.limit ?? 5;
  return (
    <div role="status" aria-label="Loading">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="mt-2 h-9 w-36" />
      {show !== "figure" && (
        <div
          className="mt-5"
          style={{
            height:
              show === "table" ? 44 + Math.min(named, 10) * 45 : HEIGHT + 32,
          }}
        >
          <Skeleton className="h-full" />
        </div>
      )}
    </div>
  );
}

export interface CardProps {
  view: SavedView;
  size: Size;
  /** The answer, with the question it answers. */
  shown?: Shown;
  waiting?: boolean;
  /** Why there is no answer. */
  problem?: string;
  onRetry?: () => void;
  handle: ReactNode;
  onSize: (size: Size) => void;
  onRemove: () => void;
  onCsv: () => void;
  onPicture: (drawing: ChartDrawing | null) => void;
}

function Answer({
  view,
  shown,
  drawing,
}: Pick<CardProps, "view"> & {
  shown: Shown;
  drawing: RefObject<ChartDrawing | null>;
}) {
  const { show, query, result } = shown;
  return (
    <div className="grid gap-4">
      <Total
        result={result}
        query={query}
        size={show === "figure" ? "large" : "figure"}
      />
      <ViewChart
        show={show}
        query={query}
        result={result}
        title={view.name}
        height={HEIGHT}
        handle={drawing}
      />
    </div>
  );
}

/** One view on the dashboard. Whatever goes wrong in it stays in it. */
export function WidgetCard(p: CardProps) {
  const { view, shown, problem, onRetry } = p;
  const drawing = useRef<ChartDrawing | null>(null);
  const failed = (text: string, retry?: () => void) => (
    <ErrorState
      title="No answer from this one"
      headingLevel={3}
      onRetry={retry}
    >
      {text}
    </ErrorState>
  );
  return (
    <Panel
      role="group"
      aria-label={view.name}
      aria-busy={p.waiting}
      className="flex h-full flex-col p-4 md:p-5"
    >
      <header className="mb-3 flex min-h-9 items-center gap-1">
        {p.handle}
        <h2 className="min-w-0 flex-1 text-heading">
          <Link
            to="/views/$viewId"
            params={{ viewId: view.id }}
            title={describe(view)}
            className="line-clamp-2 break-words hover:underline"
          >
            {view.name}
          </Link>
        </h2>
        <Menu
          align="end"
          trigger={
            <IconButton label={`More for ${view.name}`} className="-mr-2">
              <MoreIcon />
            </IconButton>
          }
        >
          <div className="max-md:hidden">
            <MenuRadioGroup
              label="Width"
              value={p.size}
              onChange={p.onSize}
              options={SIZES}
            />
            <hr className="my-1 border-line" />
          </div>
          {shown && (
            <>
              <MenuItem onSelect={p.onCsv}>Figures as CSV</MenuItem>
              <MenuItem onSelect={() => p.onPicture(drawing.current)}>
                Picture as PNG
              </MenuItem>
              <hr className="my-1 border-line" />
            </>
          )}
          <MenuItem onSelect={p.onRemove}>Take off this dashboard</MenuItem>
        </Menu>
      </header>
      <div
        data-slot="answer"
        className={cn(
          "min-w-0 flex-1 transition-opacity",
          p.waiting && shown && "opacity-60",
        )}
      >
        <CatchBoundary
          getResetKey={() => shown?.result.range.from ?? ""}
          errorComponent={({ reset }) =>
            failed("Something in it couldn’t be drawn.", reset)
          }
        >
          {problem ? (
            failed(problem, onRetry)
          ) : shown ? (
            <Answer view={view} shown={shown} drawing={drawing} />
          ) : (
            <Waiting view={view} />
          )}
        </CatchBoundary>
      </div>
      {view.missing.length > 0 && (
        <p className="mt-3 text-small text-ink-2">
          {missingText(view.missing)}
        </p>
      )}
    </Panel>
  );
}

/** Asks for a name, for a new dashboard or one there is. */
function NameDialog({
  title,
  action,
  name = "",
  onName,
  onClose,
}: {
  title: string;
  action: string;
  name?: string;
  onName: (name: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(name);
  return (
    <Dialog open title={title} onOpenChange={(open) => !open && onClose()}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!text.trim()) return;
          onName(text.trim());
          onClose();
        }}
      >
        <TextField
          label="Name"
          value={text}
          maxLength={80}
          autoFocus
          onChange={(event) => setText(event.target.value)}
        />
        <Button
          type="submit"
          variant="primary"
          className="justify-self-end"
          disabled={!text.trim()}
        >
          {action}
        </Button>
      </form>
    </Dialog>
  );
}

export interface DashboardProps extends Status {
  dashboards: Dashboard[];
  /** The one on screen. */
  current?: Dashboard;
  views: SavedView[];
  dates: RangeInput | undefined;
  today: string;
  onDates: (dates: RangeInput | undefined) => void;
  onStarter: () => void;
  onNew: (name: string) => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onPin: (view: SavedView) => void;
  onArrange: (widgets: Widget[], title: string, detail: string) => void;
  /** A card that finds its own answer. */
  card: (
    p: Pick<CardProps, "view" | "size" | "handle" | "onSize" | "onRemove">,
  ) => ReactNode;
}

function PinMenu({
  views,
  current,
  onPin,
  primary,
}: {
  views: SavedView[];
  current: Dashboard;
  onPin: (view: SavedView) => void;
  primary?: boolean;
}) {
  const navigate = useNavigate();
  const here = new Set(current.widgets.map((w) => w.viewId));
  const others = views.filter((view) => !here.has(view.id));
  return (
    <Menu
      align={primary ? "center" : "end"}
      trigger={
        <Button
          variant={primary ? "primary" : "secondary"}
          size={primary ? "md" : "sm"}
        >
          <PlusIcon width="16" height="16" />
          <span>
            Add<span className={cn(!primary && "max-md:sr-only")}> a view</span>
          </span>
        </Button>
      }
    >
      {others.map((view) => (
        <MenuItem key={view.id} label={view.name} onSelect={() => onPin(view)}>
          <span className="min-w-0 truncate">{view.name}</span>
        </MenuItem>
      ))}
      {others.length > 0 && <hr className="my-1 border-line" />}
      <MenuItem
        onSelect={() =>
          void navigate({ to: "/views/$viewId", params: { viewId: "new" } })
        }
      >
        Make a new view
      </MenuItem>
    </Menu>
  );
}

const tabClass =
  "flex min-h-11 max-w-60 items-center rounded-control px-3 text-small font-medium text-ink-2 hover:bg-sunken hover:text-ink md:min-h-8";

export function DashboardView(p: DashboardProps) {
  const { current, dashboards, views, dates } = p;
  const phone = usePhone();
  const navigate = useNavigate();
  const [asking, setAsking] = useState<"new" | "rename" | "order">();
  const close = () => setAsking(undefined);
  const byId = new Map(views.map((view) => [view.id, view]));
  const nameOf = (widget: Widget) => byId.get(widget.viewId)?.name ?? "A view";
  // A view just deleted elsewhere leaves a gap until this list is read again.
  const widgets = current?.widgets.filter((w) => byId.has(w.viewId)) ?? [];
  const named = asking === "new" && (
    <NameDialog
      title="New dashboard"
      action="Make it"
      onName={p.onNew}
      onClose={close}
    />
  );

  if (p.status === "empty")
    return (
      <>
        <PageHeader title="Dashboards" aside="Your own view of the numbers." />
        <Panel>
          <EmptyState
            art={<DashboardsArt />}
            title="Pin the questions you keep asking"
            className="py-10 md:py-16"
            actions={
              <>
                <Button variant="primary" onClick={p.onStarter}>
                  Start with a ready-made one
                </Button>
                <Button onClick={() => setAsking("new")}>
                  Start from nothing
                </Button>
              </>
            }
          >
            A dashboard keeps your saved views side by side, in the order and
            size you like. The ready-made one is yours to change.{" "}
            <Link to="/views" className="underline underline-offset-4">
              See your views
            </Link>
          </EmptyState>
        </Panel>
        {named}
      </>
    );
  if (!current)
    return (
      <>
        <PageHeader title="Dashboards" aside="Your own view of the numbers." />
        {p.status === "failed" ? (
          <ErrorState title="Couldn’t load your dashboards" onRetry={p.retry}>
            Your data is safe. Check your connection and try again.
          </ErrorState>
        ) : p.status === "loading" ? (
          <div
            role="status"
            aria-label="Loading"
            className="grid gap-4 md:grid-cols-3 md:gap-5"
          >
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className={i < 3 ? "h-40" : "h-80"} />
            ))}
          </div>
        ) : (
          <Panel>
            <EmptyState
              title="This dashboard is gone"
              actions={
                <Link to="/dashboards" className={buttonClass()}>
                  See your dashboards
                </Link>
              }
            >
              It was deleted. If that was just now, Undo brings it back.
            </EmptyState>
          </Panel>
        )}
      </>
    );

  return (
    <>
      <PageHeader
        title={current.name}
        aside="Your own view of the numbers."
        actions={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {widgets.length > 0 && (
              <>
                <DateRangePicker
                  value={dates}
                  unset="Each view’s dates"
                  today={p.today}
                  onChange={p.onDates}
                  onAsk={p.onDates}
                />
                <PinMenu views={views} current={current} onPin={p.onPin} />
              </>
            )}
            <Menu
              align="end"
              trigger={
                <IconButton label="More for this dashboard">
                  <MoreIcon />
                </IconButton>
              }
            >
              {phone && widgets.length > 1 && (
                <MenuItem onSelect={() => setAsking("order")}>
                  Put in order
                </MenuItem>
              )}
              <MenuItem onSelect={() => setAsking("rename")}>Rename</MenuItem>
              <MenuItem onSelect={p.onDelete}>Delete dashboard</MenuItem>
              <hr className="my-1 border-line" />
              <MenuItem onSelect={() => void navigate({ to: "/views" })}>
                All your views
              </MenuItem>
              <MenuItem onSelect={() => setAsking("new")}>
                New dashboard
              </MenuItem>
              <MenuItem onSelect={p.onStarter}>
                Add the ready-made one again
              </MenuItem>
            </Menu>
          </div>
        }
      />
      {dashboards.length > 1 && (
        <nav aria-label="Dashboards" className="-mt-2 mb-5 md:-mt-4">
          <ul className="-ml-3 flex flex-wrap gap-1">
            {dashboards.map(({ id, name }) => (
              <li key={id} className="min-w-0">
                <Link
                  to="/dashboards/$dashboardId"
                  params={{ dashboardId: id }}
                  search={writeDates(dates) as never}
                  aria-current={id === current.id ? "page" : undefined}
                  className={cn(
                    tabClass,
                    id === current.id && "bg-accent-wash text-accent-ink",
                  )}
                >
                  <span className="truncate">{name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {dates && widgets.length > 0 && (
        <div
          role="status"
          data-slot="shared-dates"
          className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-control bg-accent-wash px-4 py-2 text-small text-accent-ink"
        >
          <p>
            Every view shows <strong>{askedLabel(dates)}</strong> in place of
            its own dates.
          </p>
          <button
            type="button"
            className="min-h-11 font-semibold underline underline-offset-4 md:min-h-7"
            onClick={() => p.onDates(undefined)}
          >
            Use their own dates
          </button>
        </div>
      )}
      {widgets.length === 0 ? (
        <Panel>
          <EmptyState
            art={<DashboardsArt />}
            title="Nothing pinned here yet"
            actions={
              <PinMenu
                primary
                views={views}
                current={current}
                onPin={p.onPin}
              />
            }
          >
            Add the views you want to see together. Drag them into place, and
            pull their right edge to make them wider.
          </EmptyState>
        </Panel>
      ) : (
        <Board
          key={current.id}
          widgets={widgets}
          nameOf={nameOf}
          onArrange={(next, what, id) =>
            p.onArrange(
              next,
              what === "moved" ? "View moved" : "Width changed",
              nameOf(next.find((w) => w.id === id)!),
            )
          }
        >
          {(widget, handle) =>
            p.card({
              view: byId.get(widget.viewId)!,
              size: widget.size,
              handle,
              onSize: (size) =>
                p.onArrange(
                  widgets.map((w) => (w.id === widget.id ? { ...w, size } : w)),
                  "Width changed",
                  nameOf(widget),
                ),
              onRemove: () =>
                p.onArrange(
                  widgets.filter((w) => w.id !== widget.id),
                  "Taken off the dashboard",
                  nameOf(widget),
                ),
            })
          }
        </Board>
      )}
      {named}
      {asking === "rename" && (
        <NameDialog
          title="Rename dashboard"
          action="Rename"
          name={current.name}
          onName={p.onRename}
          onClose={close}
        />
      )}
      {asking === "order" && (
        <Drawer
          open
          title="Put in order"
          onOpenChange={(open) => !open && close()}
        >
          <Reorder
            label="Views on this dashboard"
            entries={widgets.map((w) => ({ id: w.id, name: nameOf(w) }))}
            onOrder={(ids) => {
              const byWidget = new Map(widgets.map((w) => [w.id, w]));
              p.onArrange(
                ids.map((id) => byWidget.get(id)!),
                "Order changed",
                current.name,
              );
            }}
          />
        </Drawer>
      )}
    </>
  );
}
