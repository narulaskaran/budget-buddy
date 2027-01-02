// Our own small icon set: 24px grid, 1.7 stroke, round ends. Icons only appear
// where they help someone act or find their way, never as decoration.
import type { SVGProps } from "react";

const icon = (paths: string, dots: [number, number][] = []) =>
  function Icon({ className, ...props }: SVGProps<SVGSVGElement>) {
    return (
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        className={className ? `shrink-0 ${className}` : "shrink-0"}
        {...props}
      >
        <path d={paths} />
        {dots.map(([cx, cy]) => (
          <circle
            key={`${cx}-${cy}`}
            cx={cx}
            cy={cy}
            r="1.25"
            fill="currentColor"
            stroke="none"
          />
        ))}
      </svg>
    );
  };

export const OverviewIcon = icon("M4 17a8 8 0 1 1 16 0M12 17l4-5M3 20.5h18");
export const TransactionsIcon = icon("M9 6h11M9 12h11M9 18h7", [
  [4.5, 6],
  [4.5, 12],
  [4.5, 18],
]);
export const BudgetsIcon = icon(
  "M12 3.5a8.5 8.5 0 1 0 8.5 8.5H12z M15.5 3.5a8.5 8.5 0 0 1 5 5h-5z",
);
export const RecurringIcon = icon(
  "M5 9a7.5 7.5 0 0 1 13.4-1.5M19 3.5v4h-4M19 15a7.5 7.5 0 0 1-13.4 1.5M5 20.5v-4h4",
);
export const AccountsIcon = icon(
  "M4 7.5h14a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 7.500V6.200L15 4v3.5M20 11.500h-4a2 2 0 0 0 0 4h4",
);
export const CashFlowIcon = icon(
  "M3 7h4c5 0 5 10 10 10h4M3 17h4c2 0 3.2-1.6 4.2-3.600M13.5 9.400C14.500 8 15.500 7 17 7h4M18.500 4.500 21 7l-2.500 2.5M18.500 14.500 21 17l-2.500 2.500",
);
export const DashboardsIcon = icon(
  "M4 4h7v9H4zM15 4h5v5h-5zM15 13h5v7h-5zM4 17h7v3H4z",
);
export const ViewsIcon = icon(
  "M6 4h12a1 1 0 0 1 1 1v15.500l-7-4-7 4V5a1 1 0 0 1 1-1zM9.500 12V9.500M14.500 12V7.500",
);
export const RulesIcon = icon("M4 5h16l-6 7.500V19l-4 1.500v-8z");
export const ConnectionsIcon = icon(
  "M9.500 14.500l5-5M10.500 7l1.500-1.500a4.600 4.600 0 0 1 6.500 6.500L17 13.500M13.500 17 12 18.500A4.600 4.600 0 0 1 5.500 12L7 10.500",
);
export const SettingsIcon = icon(
  "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5",
);
export const MoreIcon = icon("", [
  [5, 12],
  [12, 12],
  [19, 12],
]);
export const SearchIcon = icon(
  "M11 4.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM16 16l4 4",
);
export const PlusIcon = icon("M12 5v14M5 12h14");
export const CloseIcon = icon("M6 6l12 12M18 6 6 18");
export const CheckIcon = icon("M5 12.500 10 17.500 19 7");
export const ChevronDownIcon = icon("M7 10l5 5 5-5");
export const ChevronLeftIcon = icon("M14 7l-5 5 5 5");
export const ChevronRightIcon = icon("M10 7l5 5-5 5");
export const SortIcon = icon("M8 10l4-4 4 4M8 14l4 4 4-4");
export const ArrowUpIcon = icon("M12 19V5M6.500 10.500 12 5l5.500 5.500");
export const ArrowDownIcon = icon("M12 5v14M6.500 13.500 12 19l5.500-5.500");
export const CalendarIcon = icon(
  "M5 5.500h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6.500a1 1 0 0 1 1-1zM4 10h16M8.500 3.500v4M15.500 3.500v4",
);
export const FilterIcon = icon("M4 7h16M7 12h10M10 17h4");
export const TransferIcon = icon(
  "M4 8.500h15M15.500 5 19 8.500 15.500 12M20 15.500H5M8.500 12 5 15.500 8.500 19",
);
export const SplitIcon = icon(
  "M4 12h5l5-6h6M9 12l5 6h6M17 3l3 3-3 3M17 15l3 3-3 3",
);
export const RefundIcon = icon("M9 7 5 11l4 4M5 11h9a5 5 0 0 1 0 10h-2");
export const ClockIcon = icon(
  "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.500l3 1.500",
);
export const EyeOffIcon = icon(
  "M4 4l16 16M9.500 6.300A9.800 9.800 0 0 1 12 6c5 0 8 4 9 6-.4.9-1.3 2.200-2.600 3.400M6.300 7.800C4.600 9 3.500 10.800 3 12c1 2 4 6 9 6a9 9 0 0 0 3.500-.7M9.900 10a3 3 0 0 0 4.100 4.100",
);
export const AlertIcon = icon("M12 4.500 21 19.500H3zM12 10v4", [[12, 17]]);
export const SunIcon = icon(
  "M12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M18.700 5.300l-1.400 1.400M6.700 17.300l-1.400 1.400",
);
export const MoonIcon = icon(
  "M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z",
);
export const SystemIcon = icon("M4 5h16v11H4zM9 20h6M12 16v4");

/**
 * The buddy: a smiling face in a part-filled budget ring. At night it sits on
 * a tile, as in icon.svg; by day the ring stands alone and fills the space.
 */
export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      width="28"
      height="28"
      aria-hidden="true"
      focusable="false"
      className={className}
      fill="none"
      strokeLinecap="round"
    >
      <rect width="64" height="64" rx="15" fill="var(--logo-tile)" />
      <g className="origin-center scale-[1.14] dark:scale-100">
        <circle
          cx="32"
          cy="32"
          r="25"
          stroke="var(--logo-track)"
          strokeWidth="6"
        />
        <path
          d="M32 7A25 25 0 1 1 7 32"
          stroke="var(--logo-ring)"
          strokeWidth="6"
        />
        <circle cx="24" cy="27" r="4.2" fill="var(--logo-face)" />
        <circle cx="40" cy="27" r="4.2" fill="var(--logo-face)" />
        <path
          d="M21.5 36.5c2.4 4.6 5.9 6.9 10.5 6.9s8.1-2.3 10.5-6.9"
          stroke="var(--logo-face)"
          strokeWidth="5"
        />
      </g>
    </svg>
  );
}
