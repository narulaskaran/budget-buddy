import {
  Link,
  Outlet,
  useMatches,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Logo, MoreIcon, SearchIcon } from "@/components/icons";
import { Kbd } from "@/components/ui/kbd";
import { IconButton } from "@/components/ui/button";
import { lazyPart } from "@/components/ui/lazy-part";
import { notifyLoadFailure } from "@/components/ui/toast";
import { setTheme } from "@/theme/theme";
import { cn } from "@/lib/utils";
import { DemoTag } from "./demo-tag.tsx";
import { screens, type Screen } from "./nav.ts";
import { useShortcuts } from "./shortcuts.ts";
import { ThemeIcon, ThemeMenu, themeOptions } from "./theme-menu.tsx";

// Overlays load when first opened, and are fetched early once the page is idle.
const Palette = lazyPart(() => import("@/components/command-palette"));
const More = lazyPart(() => import("./more-sheet.tsx"));
const Help = lazyPart(() => import("./shortcut-help.tsx"));

const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
const searchKey = mac ? "⌘K" : "Ctrl K";

const tabs = screens.slice(0, 4);
const more = screens.slice(4);

function Brand({ compact }: { compact?: boolean }) {
  return (
    <Link
      to="/"
      className="flex min-h-11 items-center gap-2.5 rounded-control"
      aria-label="Budget Buddy, Overview"
    >
      <Logo />
      <span
        className={cn(
          "text-heading font-semibold tracking-[-0.01em]",
          compact && "md:max-lg:hidden",
        )}
      >
        Budget Buddy
      </span>
    </Link>
  );
}

/** Desktop: a named column. Tablet: the same column as icons over short names. */
const rail =
  "flex min-h-13 flex-col items-center justify-center gap-0.5 rounded-control px-0.5 text-micro font-medium hover:text-ink lg:min-h-10 lg:flex-row lg:justify-start lg:gap-3 lg:px-3 lg:text-body";

function SideLink({ screen }: { screen: Screen }) {
  const Icon = screen.icon;
  return (
    <li>
      <Link
        to={screen.to}
        activeOptions={{ exact: screen.to === "/" }}
        className={cn(
          rail,
          "group text-ink-2 transition-colors duration-(--dur-fast) hover:bg-sunken data-[status=active]:bg-accent-wash data-[status=active]:font-semibold data-[status=active]:text-ink",
        )}
      >
        <Icon className="shrink-0 group-data-[status=active]:text-accent-ink" />
        <span className="max-w-full truncate">{screen.label}</span>
      </Link>
    </li>
  );
}

function Sidebar({ onSearch }: { onSearch: () => void }) {
  return (
    <header className="sticky top-0 hidden h-dvh w-24 shrink-0 flex-col gap-4 overflow-y-auto border-r border-line bg-surface px-1.5 py-4 md:flex lg:w-60 lg:px-3">
      <div className="flex justify-center lg:justify-start lg:px-2">
        <Brand compact />
      </div>
      <button
        type="button"
        onClick={onSearch}
        className={cn(
          rail,
          "border border-line-strong text-ink-3 hover:bg-hover lg:text-small lg:font-normal",
        )}
      >
        <SearchIcon className="shrink-0" />
        <span className="lg:flex-1 lg:text-left">Search</span>
        <Kbd className="max-lg:hidden pointer-coarse:hidden">{searchKey}</Kbd>
      </button>
      <nav aria-label="Main" className="flex flex-1 flex-col">
        <ul className="flex flex-col gap-0.5">
          {screens.slice(0, 6).map((screen) => (
            <SideLink key={screen.to} screen={screen} />
          ))}
        </ul>
        <ul className="mt-3 flex flex-col gap-0.5 border-t border-line pt-3">
          {screens.slice(6, 9).map((screen) => (
            <SideLink key={screen.to} screen={screen} />
          ))}
        </ul>
        <ul className="mt-auto flex flex-col gap-0.5 pt-3">
          <li className="mb-1 empty:hidden">
            <DemoTag className="w-full max-lg:px-1 max-lg:text-micro" />
          </li>
          <SideLink screen={screens[9]} />
          <li className="flex flex-col">
            <ThemeMenu
              trigger={
                <button
                  type="button"
                  className={cn(rail, "text-ink-2 hover:bg-sunken")}
                >
                  <ThemeIcon />
                  <span>Theme</span>
                </button>
              }
            />
          </li>
        </ul>
      </nav>
    </header>
  );
}

/** Phones get four destinations under the thumb and a sheet for the rest. */
function TabBar({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const inMore = more.some((screen) => screen.to === pathname);
  useEffect(() => setOpen(false), [pathname]);
  const item =
    "flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-micro font-medium text-ink-3";
  const pill =
    "flex h-7 w-12 items-center justify-center rounded-full transition-colors duration-(--dur-base)";
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface px-1 pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {tabs.map((screen) => {
        const Icon = screen.icon;
        return (
          <Link
            key={screen.to}
            to={screen.to}
            activeOptions={{ exact: screen.to === "/" }}
            className={cn(
              item,
              "group data-[status=active]:font-semibold data-[status=active]:text-ink",
            )}
          >
            <span
              className={cn(
                pill,
                "group-data-[status=active]:bg-accent-wash group-data-[status=active]:text-accent-ink",
              )}
            >
              <Icon />
            </span>
            {screen.label}
          </Link>
        );
      })}
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setUsed(true);
          setOpen(true);
        }}
        className={cn(item, inMore && "font-semibold text-ink")}
      >
        <span className={cn(pill, inMore && "bg-accent-wash text-accent-ink")}>
          <MoreIcon />
        </span>
        More
      </button>
      {used && (
        <More.Part
          screens={more}
          open={open}
          onOpenChange={setOpen}
          onFail={() => {
            setUsed(false);
            setOpen(false);
            notifyLoadFailure("the menu");
          }}
        />
      )}
    </nav>
  );
}

export function AppShell() {
  const router = useRouter();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const title = useMatches({
    select: (matches) =>
      matches.some((match) => "globalNotFound" in match && match.globalNotFound)
        ? "Page not found"
        : matches[matches.length - 1]?.staticData.title,
  });
  const [palette, setPalette] = useState<"unused" | "open" | "closed">(
    "unused",
  );
  const [help, setHelp] = useState<"unused" | "open" | "closed">("unused");

  useEffect(() => {
    document.title =
      title && title !== "Overview"
        ? `${title} · Budget Buddy`
        : "Budget Buddy";
  }, [title]);

  useEffect(() => {
    const timer = setTimeout(() => {
      Palette.preload();
      More.preload();
      Help.preload();
    }, 1200);
    return () => clearTimeout(timer);
  }, []);

  // After a navigation, start reading at the new page's heading.
  useEffect(
    () =>
      router.subscribe("onRendered", (event) => {
        if (!event.fromLocation || !event.pathChanged) return;
        // Opening or closing something drawn over a page leaves it where it was.
        const under = (path: string) =>
          path.replace(/^(\/transactions)\/[^/]+$/, "$1");
        if (
          under(event.fromLocation.pathname) ===
          under(event.toLocation.pathname)
        )
          return;
        document
          .querySelector<HTMLElement>("[data-route-heading]")
          ?.focus({ preventScroll: true });
        window.scrollTo(0, 0);
      }),
    [router],
  );

  useShortcuts({
    palette: () => setPalette("open"),
    help: () => setHelp("open"),
    go: (key) => {
      const screen = screens.find((s) => s.key === key);
      if (screen) void navigate({ to: screen.to });
    },
  });

  const commands = [
    ...screens.map((screen) => ({
      id: screen.to,
      label: screen.label,
      group: "Go to",
      keywords: screen.about,
      run: () => void navigate({ to: screen.to }),
    })),
    ...themeOptions.map((option) => ({
      id: option.value,
      label: `Theme: ${option.label}`,
      group: "Appearance",
      keywords: "dark light mode color colour",
      run: () => setTheme(option.value),
    })),
    {
      id: "help",
      label: "Keyboard shortcuts",
      group: "Help",
      hint: "?",
      run: () => setHelp("open"),
    },
  ];

  return (
    <div className="flex min-h-dvh">
      <a
        href="#content"
        className="sr-only rounded-control bg-accent px-4 py-2 font-semibold text-on-accent focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-80"
      >
        Skip to content
      </a>
      <Sidebar onSearch={() => setPalette("open")} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-2 px-4 pt-[max(0.5rem,env(safe-area-inset-top))] md:hidden">
          <Brand />
          <DemoTag className="ml-auto" />
          <IconButton
            label="Search and commands"
            onClick={() => setPalette("open")}
          >
            <SearchIcon />
          </IconButton>
        </header>
        <main
          id="content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1160px] flex-1 px-4 pt-3 pb-28 outline-none md:px-8 md:pt-8 md:pb-16"
        >
          <Outlet />
        </main>
      </div>
      <TabBar pathname={pathname} />
      {palette !== "unused" && (
        <Palette.Part
          commands={commands}
          open={palette === "open"}
          onOpenChange={(open) => setPalette(open ? "open" : "closed")}
          onFail={() => {
            setPalette("unused");
            notifyLoadFailure("search");
          }}
        />
      )}
      {help !== "unused" && (
        <Help.Part
          searchKey={searchKey}
          open={help === "open"}
          onOpenChange={(open) => setHelp(open ? "open" : "closed")}
          onFail={() => {
            setHelp("unused");
            notifyLoadFailure("the shortcuts");
          }}
        />
      )}
    </div>
  );
}
