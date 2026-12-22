// What a budget line shows between Save and the server's answer. It is replaced
// by the server's figures; until then its parts must still agree.

export type Predictable = {
  budgeted: boolean;
  budgetCents: number;
  rolloverInCents: number;
  effectiveCents: number;
  netSpendCents: number;
  leftCents: number;
  source: "this-month" | "from-now-on" | null;
  rolloverStartMonth: string | null;
};

export function predict<T extends Predictable>(
  line: T,
  save: {
    amountCents?: number;
    scope?: "this-month" | "from-now-on";
    rollover?: "on" | "off" | "reset";
  },
): T {
  // A month with its own amount keeps it through "from now on".
  const amount =
    save.scope === "from-now-on" && line.source === "this-month"
      ? undefined
      : save.amountCents;
  const budgetCents = amount ?? line.budgetCents;
  // Off and reset drop what was carried; switching on carries nothing yet.
  const rolloverInCents = save.rollover ? 0 : line.rolloverInCents;
  const effectiveCents = budgetCents + rolloverInCents;
  return {
    ...line,
    budgeted: line.budgeted || amount !== undefined,
    budgetCents,
    rolloverInCents,
    effectiveCents,
    leftCents: effectiveCents - line.netSpendCents,
    rolloverStartMonth:
      save.rollover === "off"
        ? null
        : save.rollover
          ? (line.rolloverStartMonth ?? "")
          : line.rolloverStartMonth,
  };
}
