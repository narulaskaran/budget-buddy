// Search from anywhere: the screens and actions at once, and, once something is
// typed, the categories, accounts and transactions that match it.
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { CategoryMark } from "@/components/category";
import CommandPalette, { type Command } from "@/components/command-palette";
import { AccountsIcon, SearchIcon } from "@/components/icons";
import { MoneyAmount } from "@/components/money-amount";
import { api, keys, unwrap } from "@/lib/api";
import { fullDate } from "@/lib/date";
import { useAccounts, useCategories } from "@/lib/queries";
import { useSettled } from "@/lib/use-settled";

const SHOWN = 6;
const mark =
  "flex size-7 shrink-0 items-center justify-center rounded-full bg-sunken text-ink-2";

export default function Search({
  commands,
  open,
  onOpenChange,
}: {
  commands: Command[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const typed = open ? text.trim() : "";
  const asked = useSettled(typed, typed ? 150 : 0);
  const wanted = typed.length > 1;
  const categories = useCategories();
  const accounts = useAccounts();
  const query = { search: asked, limit: SHOWN };
  const found = useQuery({
    queryKey: keys.list(query),
    enabled: wanted && asked.length > 1,
    queryFn: ({ signal }) =>
      unwrap(api.GET("/api/v1/transactions", { signal, params: { query } })),
  });
  const rows = found.data?.items ?? [];

  const more: Command[] = !wanted
    ? []
    : [
        ...(categories.data?.categories ?? []).map((c) => ({
          id: `category ${c.id}`,
          label: c.name,
          group: "Categories",
          mark: <CategoryMark category={c} size="sm" />,
          run: () =>
            void navigate({
              to: "/transactions",
              search: { categories: c.id },
            }),
        })),
        ...(accounts.data ?? []).map((a) => ({
          id: `account ${a.id}`,
          label: a.name,
          group: "Accounts",
          mark: (
            <span aria-hidden="true" className={mark}>
              <AccountsIcon width="16" height="16" />
            </span>
          ),
          run: () =>
            void navigate({
              to: "/accounts/$accountId",
              params: { accountId: a.id },
            }),
        })),
        ...rows.map((row) => {
          const category = categories.data?.byId.get(row.categoryId ?? "");
          return {
            id: `transaction ${row.id}`,
            label: row.merchant,
            group: "Transactions",
            // The server matches more than the name: notes and the bank's text.
            keywords: asked,
            detail: [fullDate(row.date), category?.name]
              .filter(Boolean)
              .join(" · "),
            mark: <CategoryMark category={category ?? null} size="sm" />,
            aside: (
              <MoneyAmount
                cents={row.amountCents}
                kind="flow"
                size="row"
                neutral={row.type === "transfer"}
              />
            ),
            run: () =>
              void navigate({
                to: "/transactions/$id",
                params: { id: row.id },
                search: { search: asked },
              }),
          };
        }),
        ...(found.data?.nextCursor
          ? [
              {
                id: "every transaction",
                label: `See every transaction for “${asked}”`,
                group: "Transactions",
                keywords: asked,
                mark: (
                  <span aria-hidden="true" className={mark}>
                    <SearchIcon width="16" height="16" />
                  </span>
                ),
                run: () =>
                  void navigate({
                    to: "/transactions",
                    search: { search: asked },
                  }),
              },
            ]
          : []),
      ];

  return (
    <CommandPalette
      commands={[...commands, ...more]}
      open={open}
      onOpenChange={(next) => {
        setText("");
        onOpenChange(next);
      }}
      onText={setText}
      looking={wanted && (asked !== typed || found.isFetching)}
      failed={wanted && found.isError}
    />
  );
}
