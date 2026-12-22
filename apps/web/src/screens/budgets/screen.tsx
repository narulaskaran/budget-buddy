import type { QueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { api, unwrap } from "@/lib/api";
import { addMonths, monthOf } from "@/lib/months";
import type { Category } from "@/types";
import { chartColor } from "@/lib/colour";
import {
  monthKeys,
  useBudgetData,
  useWrite,
  type Budgets as Data,
  type Group,
  type Write,
} from "./data";
import type { Change } from "./organise";
import { Budgets, type GroupLines, type Line } from "./view";

export function BudgetsScreen() {
  const { month: asked } = useSearch({ from: "/budgets" });
  const navigate = useNavigate({ from: "/budgets" });
  const data = useBudgetData(asked);
  const write = useWrite();
  const { budgets, summary, groups, suggestions } = data;
  const month = budgets?.month ?? data.month ?? "";

  const ready = budgets && summary && groups;
  const byId = new Map(budgets?.items.map((i) => [i.categoryId, i]));
  const category = (c: Group["categories"][number]): Category => ({
    id: c.id,
    name: c.name,
    emoji: c.emoji ?? "🏷️",
    color: chartColor(c.colour),
  });
  const totals = new Map(budgets?.groups.map((g) => [g.groupId, g]));
  const lines: GroupLines[] = ready
    ? groups.map((g) => ({
        id: g.id,
        name: g.name,
        excluded: g.excluded,
        spent: totals.get(g.id)?.spentCents ?? 0,
        budgetedSpent: totals.get(g.id)?.budgetedSpentCents ?? 0,
        limit: totals.get(g.id)?.limitCents ?? 0,
        items: g.categories.flatMap((c): Line[] => {
          const item = byId.get(c.id);
          if (!item) return [];
          return [
            {
              category: category(c),
              budgeted: item.budgeted,
              budgetCents: item.budgetCents,
              rolloverCents: item.rolloverInCents,
              effectiveCents: item.effectiveCents,
              spentCents: item.netSpendCents,
              leftCents: item.leftCents,
              source: item.source,
              nextMonthCents: item.nextMonthCents,
              nextChangeMonth: item.nextChangeMonth,
              carry: item.rolloverStartMonth !== null,
              day: summary.day,
              daysInMonth: summary.daysInMonth,
            },
          ];
        }),
      }))
    : [];
  const categories = new Map(
    lines.flatMap((g) => g.items).map((l) => [l.category.id, l]),
  );
  const offered = (suggestions?.items ?? []).flatMap((s) => {
    const line = categories.get(s.categoryId);
    return line && s.amountCents
      ? [{ category: line.category, cents: s.amountCents }]
      : [];
  });

  const free =
    summary && summary.freeToSpendCents !== null && summary.budgetCents !== null
      ? {
          month: summary.month,
          freeCents: summary.freeToSpendCents,
          budgetCents: summary.budgetCents,
          billsCents: summary.billsCents,
          spentCents: summary.nonRecurringSpendCents,
          daysLeft: summary.daysLeft,
        }
      : null;

  return (
    <Budgets
      status={data.failed ? "failed" : ready ? "ready" : "loading"}
      retry={data.retry}
      month={month}
      summary={free}
      totalCents={summary?.netSpendCents ?? 0}
      groups={lines}
      catalog={groups ?? []}
      uncategorisedCents={budgets?.uncategorisedSpendCents ?? 0}
      planned={budgets?.planned ?? true}
      suggestions={offered}
      average={summary?.averageCents ?? null}
      averagePace={summary?.averagePaceCents ?? null}
      actual={summary?.nonRecurringSpendCents ?? 0}
      enabled={!budgets?.budgetingOff}
      onEnable={(on) =>
        write({
          title: on ? "Budgets on" : "Budgets off",
          now: (client) =>
            patch(client, month, (b) => ({ ...b, budgetingOff: !on })),
          run: () =>
            unwrap(api.PATCH("/api/v1/budgeting", { body: { off: !on } })),
        })
      }
      onMonth={(step) =>
        void navigate({
          search: { month: addMonths(data.month ?? month, step) },
        })
      }
      onSave={({ id, amountCents, scope, rollover }) => {
        const name = categories.get(id)?.category.name ?? "Budget";
        write({
          title: `${name} saved`,
          now: (client) =>
            patch(client, month, (b) => ({
              ...b,
              items: b.items.map((i) => {
                // What this month shows at once; the server sends the rest.
                if (i.categoryId !== id || amountCents === undefined) return i;
                if (scope === "from-now-on" && i.source === "this-month")
                  return i;
                return { ...i, budgeted: true, budgetCents: amountCents };
              }),
            })),
          run: () =>
            unwrap(
              api.PUT("/api/v1/budgets/{id}", {
                params: { path: { id } },
                body: {
                  month,
                  amountCents,
                  scope,
                  rollover: rollover && {
                    mode: rollover,
                    // Switching on starts today, whatever month is on screen.
                    month:
                      rollover === "on" && data.today
                        ? monthOf(data.today)
                        : month,
                  },
                },
              }),
            ),
        });
      }}
      onStart={(amounts) =>
        write({
          title: "Budgets set",
          run: () =>
            unwrap(
              api.POST("/api/v1/budgets/apply", {
                body: {
                  month,
                  items: Object.entries(amounts).map(
                    ([categoryId, amountCents]) => ({
                      categoryId,
                      amountCents,
                    }),
                  ),
                },
              }),
            ),
        })
      }
      onManage={(change) => write(manage(change, groups ?? []))}
    />
  );
}

function patch(client: QueryClient, month: string, to: (b: Data) => Data) {
  client.setQueryData<Data>(monthKeys.budgets(month), (old) => old && to(old));
}

function catalog(client: QueryClient, to: (groups: Group[]) => Group[]) {
  client.setQueryData<Group[]>(monthKeys.groups, (old) => old && to(old));
}

const inOrder = <T extends { id: string }>(rows: T[], ids: string[]) =>
  ids.flatMap((id) => rows.find((r) => r.id === id) ?? []);

/** One change from the Organise drawer as a write, with its instant form. */
function manage(change: Change, groups: Group[]): Write {
  const all = groups.flatMap((g) => [g, ...g.categories]);
  const name = (id: string) => all.find((x) => x.id === id)?.name ?? "";
  // The same field on a group or on a category.
  const fields = (
    group: boolean,
    id: string,
    body: { name?: string; colour?: string; excluded?: boolean },
    title: string,
  ): Write => ({
    title,
    now: (client) =>
      catalog(client, (list) =>
        list.map((g) => ({
          ...g,
          ...(g.id === id ? body : {}),
          categories: g.categories.map((c) =>
            c.id === id ? { ...c, ...body } : c,
          ),
        })),
      ),
    run: () => {
      const options = { params: { path: { id } }, body };
      return group
        ? unwrap(api.PATCH("/api/v1/category-groups/{id}", options))
        : unwrap(api.PATCH("/api/v1/categories/{id}", options));
    },
  });
  const drop = (client: QueryClient, id: string) =>
    catalog(client, (list) =>
      list
        .filter((g) => g.id !== id)
        .map((g) => ({
          ...g,
          categories: g.categories.filter((c) => c.id !== id),
        })),
    );

  switch (change.type) {
    case "rename":
      return fields(
        change.group,
        change.id,
        { name: change.name },
        `Renamed to ${change.name}`,
      );
    case "recolour":
      return fields(
        change.group,
        change.id,
        { colour: change.colour },
        `${name(change.id)} recoloured`,
      );
    case "exclude":
      return fields(
        change.group,
        change.id,
        { excluded: change.excluded },
        `${name(change.id)} ${change.excluded ? "excluded" : "included"}`,
      );
    case "add-group":
      return {
        title: `Added ${change.name}`,
        run: () =>
          unwrap(
            api.POST("/api/v1/category-groups", {
              body: { name: change.name },
            }),
          ),
      };
    case "add-category":
      return {
        title: `Added ${change.name}`,
        run: () =>
          unwrap(
            api.POST("/api/v1/categories", {
              body: { name: change.name, groupId: change.groupId },
            }),
          ),
      };
    case "move":
      return {
        title: `Moved ${name(change.id)} to ${name(change.groupId)}`,
        now: (client) =>
          catalog(client, (list) => {
            const moved = list
              .flatMap((g) => g.categories)
              .find((c) => c.id === change.id);
            return list.map((g) => ({
              ...g,
              categories: [
                ...g.categories.filter((c) => c.id !== change.id),
                ...(moved && g.id === change.groupId
                  ? [{ ...moved, groupId: g.id }]
                  : []),
              ],
            }));
          }),
        run: () =>
          unwrap(
            api.PATCH("/api/v1/categories/{id}", {
              params: { path: { id: change.id } },
              body: { groupId: change.groupId },
            }),
          ),
      };
    case "merge":
      return {
        title: `Merged ${name(change.id)} into ${name(change.intoId)}`,
        now: (client) => drop(client, change.id),
        run: () => {
          const options = {
            params: { path: { id: change.id } },
            body: { intoId: change.intoId },
          };
          return change.group
            ? unwrap(api.POST("/api/v1/category-groups/{id}/merge", options))
            : unwrap(api.POST("/api/v1/categories/{id}/merge", options));
        },
      };
    case "delete":
      return {
        title: `Deleted ${name(change.id)}`,
        now: (client) => drop(client, change.id),
        run: () => {
          const path = { id: change.id };
          if (!change.group)
            return unwrap(
              api.DELETE("/api/v1/categories/{id}", {
                params: { path, query: { moveToId: change.moveToId } },
              }),
            );
          // A group with categories is emptied into another by merging.
          const options = { params: { path } };
          return change.moveToId
            ? unwrap(
                api.POST("/api/v1/category-groups/{id}/merge", {
                  ...options,
                  body: { intoId: change.moveToId },
                }),
              )
            : unwrap(api.DELETE("/api/v1/category-groups/{id}", options));
        },
      };
    case "order-groups":
      return {
        title: "Groups reordered",
        now: (client) => catalog(client, (list) => inOrder(list, change.ids)),
        run: () =>
          unwrap(
            api.PUT("/api/v1/category-groups/order", {
              body: { ids: change.ids },
            }),
          ),
      };
    case "order-categories":
      return {
        title: "Categories reordered",
        now: (client) =>
          catalog(client, (list) =>
            list.map((g) =>
              g.id === change.groupId
                ? { ...g, categories: inOrder(g.categories, change.ids) }
                : g,
            ),
          ),
        run: () =>
          unwrap(
            api.PUT("/api/v1/category-groups/{id}/order", {
              params: { path: { id: change.groupId } },
              body: { ids: change.ids },
            }),
          ),
      };
  }
}
