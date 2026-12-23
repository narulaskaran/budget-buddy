// Empty-state drawings: faint outlines of what each screen will hold, in the
// theme's own colours. Decorative; the words beside them carry the meaning.
import type { ReactNode } from "react";

function Art({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 320 140"
      aria-hidden="true"
      focusable="false"
      className="h-auto w-full"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

const ghost = "var(--skeleton)";
const line = "var(--line-strong)";
const spark = "var(--answer-good)";
const coin = (x: number, y: number, r = 9) => (
  <g>
    <circle cx={x} cy={y} r={r} fill={spark} />
    <path
      d={`M${x - r * 0.45} ${y + r * 0.15}q${r * 0.45} ${r * 0.55} ${r * 0.9} 0`}
      stroke="var(--on-answer)"
      strokeWidth={r * 0.18}
    />
    <circle
      cx={x - r * 0.32}
      cy={y - r * 0.22}
      r={r * 0.11}
      fill="var(--on-answer)"
    />
    <circle
      cx={x + r * 0.32}
      cy={y - r * 0.22}
      r={r * 0.11}
      fill="var(--on-answer)"
    />
  </g>
);
const bar = (x: number, y: number, w: number, fill = ghost, h = 10) => (
  <rect x={x} y={y} width={w} height={h} rx={h / 2} fill={fill} />
);

export const OverviewArt = () => (
  <Art>
    <path d="M20 122h280" stroke={line} />
    <path
      d="M20 122 300 34"
      stroke={line}
      strokeWidth="2"
      strokeDasharray="6 6"
    />
    <path
      d="M20 122c26-4 30-30 56-32s26 8 48-4 22-30 50-28"
      stroke="var(--chart-1)"
      strokeWidth="3"
    />
    {coin(176, 58, 12)}
    {bar(20, 16, 120, ghost, 26)}
    {bar(20, 50, 76)}
  </Art>
);

export const TransactionsArt = () => (
  <Art>
    {[18, 58, 98].map((y, i) => (
      <g key={y}>
        <circle cx="34" cy={y + 12} r="13" fill={ghost} />
        {bar(58, y + 2, [118, 92, 134][i]!)}
        {bar(58, y + 18, [62, 74, 48][i]!, ghost, 7)}
        {bar([248, 256, 240][i]!, y + 8, [52, 44, 60][i]!)}
        {i < 2 && <path d={`M20 ${y + 33}h280`} stroke={line} />}
      </g>
    ))}
    {coin(34, 30, 13)}
  </Art>
);

export const BudgetsArt = () => (
  <Art>
    {[
      [22, 168, "var(--good)"],
      [62, 232, "var(--warn)"],
      [102, 96, "var(--good)"],
    ].map(([y, w, fill]) => (
      <g key={y}>
        {bar(20, Number(y), 70, ghost, 8)}
        {bar(20, Number(y) + 16, 280, ghost, 12)}
        {bar(20, Number(y) + 16, Number(w), String(fill), 12)}
      </g>
    ))}
    <path
      d="M128 30v106"
      stroke="var(--ink-3)"
      strokeWidth="2"
      strokeDasharray="3 5"
    />
    {coin(128, 18, 10)}
  </Art>
);

export const RecurringArt = () => (
  <Art>
    <path d="M20 74h280" stroke={line} strokeWidth="2" />
    {[44, 100, 156, 212, 268].map((x, i) => (
      <g key={x}>
        {i === 2 ? (
          coin(x, 74, 15)
        ) : (
          <circle
            cx={x}
            cy="74"
            r="9"
            fill={i < 2 ? "var(--good)" : "var(--surface)"}
            stroke={i < 2 ? "none" : line}
            strokeWidth="2"
          />
        )}
        {bar(x - 18, i % 2 ? 100 : 36, 36, ghost, 9)}
        <path d={`M${x} ${i % 2 ? 86 : 50}v${i % 2 ? 10 : 12}`} stroke={line} />
      </g>
    ))}
  </Art>
);

export const AccountsArt = () => (
  <Art>
    <path
      d="M20 96c34-4 46-30 80-28s44 20 78 8 46-48 122-52"
      stroke="var(--chart-3)"
      strokeWidth="3"
    />
    <path
      d="M20 96c34-4 46-30 80-28s44 20 78 8 46-48 122-52v92H20z"
      fill="var(--chart-3)"
      opacity="0.1"
    />
    <path d="M20 116h280" stroke={line} />
    {bar(20, 126, 90)}
    {bar(246, 126, 54)}
    {coin(300, 24, 12)}
  </Art>
);

export const CashFlowArt = () => (
  <Art>
    <g opacity="0.3">
      <path
        d="M32 20c120 0 130-4 256-4v34c-126 0-136 30-256 30z"
        fill="var(--chart-1)"
      />
      <path
        d="M32 82c120 0 130-12 256-12v28c-126 0-136 6-256 6z"
        fill="var(--chart-2)"
      />
      <path
        d="M32 106c120 0 130 12 256 12v10c-126 0-136-10-256-10z"
        fill="var(--chart-3)"
      />
    </g>
    <rect x="20" y="20" width="12" height="98" rx="3" fill={spark} />
    <rect x="288" y="16" width="12" height="34" rx="3" fill="var(--chart-1)" />
    <rect x="288" y="70" width="12" height="28" rx="3" fill="var(--chart-2)" />
    <rect x="288" y="118" width="12" height="10" rx="3" fill="var(--chart-3)" />
  </Art>
);

export const DashboardsArt = () => (
  <Art>
    <rect
      x="20"
      y="14"
      width="168"
      height="112"
      rx="14"
      stroke={line}
      strokeWidth="1.5"
    />
    {[0, 1, 2, 3, 4].map((i) => (
      <rect
        key={i}
        x={40 + i * 28}
        y={104 - [34, 56, 44, 72, 60][i]!}
        width="14"
        height={[34, 56, 44, 72, 60][i]!}
        rx="4"
        fill={i === 3 ? spark : ghost}
      />
    ))}
    <rect
      x="200"
      y="14"
      width="100"
      height="62"
      rx="14"
      stroke={line}
      strokeWidth="1.5"
    />
    <path
      d="M216 58l18-12 16 6 34-22"
      stroke="var(--chart-1)"
      strokeWidth="3"
    />
    <rect
      x="200"
      y="86"
      width="100"
      height="40"
      rx="14"
      stroke={line}
      strokeWidth="1.5"
    />
    {bar(216, 101, 52)}
  </Art>
);

export const RulesArt = () => (
  <Art>
    {[
      [24, 46, 92],
      [62, 70, 62],
      [100, 36, 84],
    ].map(([y, a, b], i) => (
      <g key={y}>
        <rect x="20" y={y} width="42" height="24" rx="12" stroke={line} />
        {bar(32, y! + 8, 18, ghost, 8)}
        <rect x="70" y={y} width={a! + 28} height="24" rx="12" fill={ghost} />
        <path
          d={`M${a! + 108} ${y! + 12}h30m-7-6 7 6-7 6`}
          stroke="var(--ink-3)"
          strokeWidth="2"
        />
        <rect
          x={a! + 148}
          y={y}
          width={Math.min(b!, 150 - a!)}
          height="24"
          rx="12"
          fill={i === 0 ? "var(--accent-wash)" : ghost}
          stroke={i === 0 ? spark : "none"}
        />
      </g>
    ))}
  </Art>
);

export const SlotsArt = () => (
  <Art>
    {Array.from({ length: 10 }, (_, i) => {
      const x = 48 + (i % 5) * 56;
      const y = i < 5 ? 46 : 100;
      return i === 0 ? (
        <g key={i}>
          <circle cx={x} cy={y} r="20" stroke={spark} strokeWidth="2.5" />
          {coin(x, y, 13)}
        </g>
      ) : (
        <circle
          key={i}
          cx={x}
          cy={y}
          r="20"
          stroke={line}
          strokeWidth="2"
          strokeDasharray="5 6"
        />
      );
    })}
  </Art>
);
