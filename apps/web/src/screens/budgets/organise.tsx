import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField, Select } from "@/components/ui/field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { MoneyAmount } from "@/components/money-amount";
import { monthName } from "@/lib/date";
import { stack, meta } from "../shared";
import { chartColor, swatches } from "@/lib/colour";
import { api, unwrap } from "@/lib/api";
import { monthKeys, type Group } from "./data";
import { Reorder } from "@/components/reorder";
import type { Line } from "./view";

export type Change =
  | { type: "rename"; group: boolean; id: string; name: string }
  | { type: "recolour"; group: boolean; id: string; colour: string }
  | { type: "exclude"; group: boolean; id: string; excluded: boolean }
  | { type: "add-group"; name: string }
  | { type: "add-category"; groupId: string; name: string }
  | { type: "move"; id: string; groupId: string }
  | { type: "merge"; group: boolean; id: string; intoId: string }
  | { type: "delete"; group: boolean; id: string; moveToId?: string }
  | { type: "order-groups"; ids: string[] }
  | { type: "order-categories"; groupId: string; ids: string[] };

type Action =
  | "Rename"
  | "Recolour"
  | "Move to group"
  | "Add category"
  | "Add group"
  | "Exclude"
  | "Include again"
  | "Merge"
  | "Delete";

export function Organise({
  month,
  groups,
  lines,
  initial,
  apply,
  close,
  budget,
}: {
  month: string;
  groups: Group[];
  lines: Line[];
  initial: string;
  apply: (c: Change) => void;
  close: () => void;
  budget: (categoryId: string) => void;
}) {
  const [view, show] = useState<"edit" | "order">("edit");
  const [id, pick] = useState(initial);
  const [chosen, choose] = useState<Action>("Rename");
  const [name, type] = useState("");
  const [target, to] = useState("");
  const [colour, set] = useState<string>(swatches[0].hex);
  const [ordered, orderIn] = useState("");

  const entities = groups.flatMap((g) => [
    { ...g, group: true, groupId: g.id, count: g.categories.length },
    ...g.categories.map((c) => ({
      ...c,
      group: false,
      count: 0,
    })),
  ]);
  const item = entities.find((i) => i.id === id) ?? entities[0];
  const actions: Action[] = item
    ? [
        "Rename",
        "Recolour",
        ...(item.group ? [] : (["Move to group"] as const)),
        "Add category",
        "Add group",
        item.excluded ? "Include again" : "Exclude",
        "Merge",
        "Delete",
      ]
    : ["Add group"];
  const action = actions.includes(chosen) ? chosen : actions[0]!;
  const moving = action === "Merge" || action === "Delete";
  const naming = action === "Rename" || action.startsWith("Add");
  const options = entities.filter(
    (i) => i.group === item?.group && i.id !== item?.id,
  );
  const into = options.find((i) => i.id === target);
  const line = lines.find((l) => l.category.id === item?.id);

  const usage = useQuery({
    queryKey: monthKeys.usage(item?.id ?? "", target, month),
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/categories/{id}/usage", {
          params: {
            path: { id: item!.id },
            query: { intoId: target || undefined, month },
          },
        }),
      ),
    enabled: moving && !!item && !item.group,
  });
  // Deleting something with nothing in it needs nowhere to move to.
  const holds = item?.group ? item.count > 0 : usage.data?.inUse;
  const needsTarget = action === "Merge" || (action === "Delete" && !!holds);
  const unknown = moving && !item?.group && !usage.data;

  const orderGroup = groups.find((g) => g.id === ordered);

  function submit() {
    if (!item && action !== "Add group") return;
    const trimmed = name.trim();
    if (action === "Add group") apply({ type: "add-group", name: trimmed });
    else if (!item) return;
    else if (action === "Rename")
      apply({
        type: "rename",
        group: item.group,
        id: item.id,
        name: trimmed,
      });
    else if (action === "Add category")
      apply({ type: "add-category", groupId: item.groupId, name: trimmed });
    else if (action === "Recolour")
      apply({ type: "recolour", group: item.group, id: item.id, colour });
    else if (action === "Move to group")
      apply({ type: "move", id: item.id, groupId: target });
    else if (action === "Exclude" || action === "Include again")
      apply({
        type: "exclude",
        group: item.group,
        id: item.id,
        excluded: action === "Exclude",
      });
    else if (action === "Merge")
      apply({
        type: "merge",
        group: item.group,
        id: item.id,
        intoId: target,
      });
    else
      apply({
        type: "delete",
        group: item.group,
        id: item.id,
        moveToId: needsTarget ? target : undefined,
      });
    close();
  }

  return (
    <div className={stack}>
      <SegmentedControl
        label="What to do"
        value={view}
        onChange={show}
        options={[
          { value: "edit", label: "Edit" },
          { value: "order", label: "Reorder" },
        ]}
        className="justify-self-start"
      />
      {view === "order" ? (
        <>
          <Select
            label="Reorder"
            value={orderGroup?.id ?? ""}
            options={[
              { value: "", label: "Groups" },
              ...groups.map((g) => ({
                value: g.id,
                label: `Categories in ${g.name}`,
              })),
            ]}
            onChange={orderIn}
          />
          <p className={meta}>
            Drag a handle, or focus it and use the arrow keys.
          </p>
          <Reorder
            key={orderGroup?.id ?? ""}
            label={orderGroup ? `Categories in ${orderGroup.name}` : "Groups"}
            entries={orderGroup?.categories ?? groups}
            onOrder={(ids) =>
              apply(
                orderGroup
                  ? {
                      type: "order-categories",
                      groupId: orderGroup.id,
                      ids,
                    }
                  : { type: "order-groups", ids },
              )
            }
          />
        </>
      ) : (
        <>
          {item && (
            <Select
              label="Group or category"
              value={item.id}
              options={entities.map((i) => ({
                value: i.id,
                label: `${i.group ? "" : "\u2003"}${i.name}${i.excluded ? " (excluded)" : ""}`,
              }))}
              onChange={(v) => {
                pick(v);
                to("");
                type("");
              }}
            />
          )}
          {item && !item.group && !item.excluded && (
            <Button onClick={() => budget(item.id)}>
              {line?.budgeted ? "Change budget" : "Set a budget"}
            </Button>
          )}
          <Select
            label="Action"
            value={action}
            options={actions.map((value) => ({ value, label: value }))}
            onChange={(v) => {
              choose(v);
              to("");
            }}
          />
          {naming && (
            <TextField
              label="New name"
              maxLength={80}
              value={name}
              onChange={(e) => type(e.target.value)}
              hint={
                action === "Add category" && item
                  ? `In ${groups.find((g) => g.id === item.groupId)?.name}`
                  : undefined
              }
            />
          )}
          {action === "Recolour" && (
            <Select
              label="Colour"
              value={colour}
              onChange={set}
              options={swatches.map((s) => {
                const current =
                  item?.colour ??
                  (item && !item.group
                    ? groups.find((g) => g.id === item.groupId)?.colour
                    : null) ??
                  null;
                return {
                  value: s.hex as string,
                  label:
                    s.color === chartColor(current)
                      ? `${s.name} (now)`
                      : s.name,
                };
              })}
            />
          )}
          {action === "Move to group" && item && (
            <Select
              label="Group"
              value={target}
              onChange={to}
              options={groups
                .filter((g) => g.id !== item.groupId)
                .map((g) => ({ value: g.id, label: g.name }))}
            />
          )}
          {(action === "Exclude" || action === "Include again") && item && (
            <p className={meta} data-preview="">
              {action === "Include again" ? (
                `${item.name} counts in budgets and spending again.`
              ) : (
                <>
                  {item.name} stops counting in budgets and Free to Spend.
                  Nothing is deleted.
                  {line && (
                    <>
                      {" "}
                      <MoneyAmount cents={line.spentCents} /> spent this month
                      drops out.
                    </>
                  )}
                </>
              )}
            </p>
          )}
          {needsTarget && (
            <Select
              label="Move contents to"
              value={target}
              options={options.map((i) => ({ value: i.id, label: i.name }))}
              onChange={to}
            />
          )}
          {moving && item && (
            <div className={meta} data-preview="" aria-live="polite">
              {usage.isError ? (
                <p>
                  Couldn’t check what would move.{" "}
                  <Button size="sm" onClick={() => void usage.refetch()}>
                    Try again
                  </Button>
                </p>
              ) : unknown ? (
                <Skeleton className="h-10" />
              ) : item.group ? (
                item.count === 0 ? (
                  <p>{item.name} is empty. It will just be removed.</p>
                ) : (
                  <p>
                    {plural(item.count, "category", "categories")} move
                    {item.count === 1 ? "s" : ""} to{" "}
                    {into?.name ?? "the group you pick"}:{" "}
                    {groups
                      .find((g) => g.id === item.id)!
                      .categories.map((c) => c.name)
                      .join(", ")}
                    . Then {item.name} is removed.
                  </p>
                )
              ) : !needsTarget ? (
                <p>Nothing is in {item.name}. It will just be removed.</p>
              ) : (
                <>
                  <p>
                    {moved(usage.data!)} to{" "}
                    {into?.name ?? "the category you pick"}.
                  </p>
                  {usage.data!.spentCents !== 0 && (
                    <p>
                      Includes <MoneyAmount cents={usage.data!.spentCents} />{" "}
                      spent in {monthName(month)}.
                    </p>
                  )}
                  {usage.data!.budgetCents !== null && (
                    <p>
                      Its <MoneyAmount cents={usage.data!.budgetCents} /> budget
                      is added to the {into?.name ?? "other"} budget.
                    </p>
                  )}
                  {usage.data!.intoExcluded && (
                    <p>
                      {into?.name} is excluded, so none of it will count there.
                    </p>
                  )}
                  {usage.data!.restartsRollover && (
                    <p>Rollover for {into?.name} starts again this month.</p>
                  )}
                </>
              )}
            </div>
          )}
          <Button
            variant={action === "Delete" ? "danger" : "primary"}
            disabled={
              unknown ||
              (needsTarget && !into) ||
              (action === "Move to group" && !target) ||
              (naming && !name.trim())
            }
            onClick={submit}
          >
            {action}
          </Button>
        </>
      )}
    </div>
  );
}

/** "358 transactions and 1 rule move", leaving out what there is none of. */
function moved(u: { transactions: number; recurrings: number; rules: number }) {
  const parts = [
    u.transactions && plural(u.transactions, "transaction"),
    u.recurrings && plural(u.recurrings, "recurring bill"),
    u.rules && plural(u.rules, "rule"),
  ].filter((part) => part !== 0);
  if (!parts.length) return "Its budget and settings move";
  const last = parts.pop()!;
  const list = parts.length ? `${parts.join(", ")} and ${last}` : last;
  const one = u.transactions + u.recurrings + u.rules === 1;
  return `${list} ${one ? "moves" : "move"}`;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;
