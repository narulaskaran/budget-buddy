// The Accounts screen on the server's data. Every figure is the API's.
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { buttonClass } from "@/components/ui/button";
import { api, keys, unwrap } from "@/lib/api";
import { useCategories, useStatus } from "@/lib/queries";
import type { Txn } from "@/types";
import {
  rangeStart,
  useAccountChange,
  type ApiAccount,
  type Trades,
  type Range,
} from "./data";
import type { AccountChange } from "./editor";
import { Accounts, day, type Account, type AccountsProps } from "./view";

const KINDS: Record<string, string> = {
  checking: "Checking",
  savings: "Savings",
  cash: "Cash",
  credit: "Credit cards",
  loan: "Loans",
  investment: "Investments",
  property: "Property",
  other: "Other",
};
const MANUAL = {
  Cash: "cash",
  Car: "other",
  Home: "property",
  Debt: "loan",
} as const;

/** "11%", and never "0%" for a card that is used a little. */
const percent = (share: number) =>
  share > 0 && share < 0.005 ? "Under 1%" : `${Math.round(share * 100)}%`;

function present(a: ApiAccount, today: string): Account {
  return {
    id: a.id,
    name: a.displayName ?? "Account",
    bankName: a.userName && a.name && !a.manual ? a.name : undefined,
    manual: a.manual ? a.kind : undefined,
    hidden: a.hidden,
    closed: !!a.closedDate,
    closedDate: a.closedDate ?? undefined,
    asOf: a.asOf ? `As of ${day(a.asOf, today)}` : "No balance yet",
    balance: a.balanceCents,
    estimated: a.estimated,
    debt:
      a.kind === "loan" ||
      a.kind === "credit" ||
      (a.balanceCents !== null && a.balanceCents < 0),
    note:
      [a.manual && "Manual", a.estimated && "Estimated"]
        .filter(Boolean)
        .join(" · ") || undefined,
    limit:
      a.utilisation === null ? undefined : (a.creditLimitCents ?? undefined),
    usage: a.utilisation === null ? undefined : percent(a.utilisation),
    currency: a.currency === "USD" ? undefined : a.currency,
  };
}

const useGroups = () =>
  useQuery({
    queryKey: [...keys.accounts, "groups"],
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/account-groups", {
          params: {
            query: { includeHidden: "true", includeClosed: "true" },
          },
        }),
      ),
  });

/** The words for loading, failed and ready, over several questions at once. */
function statusOf(
  queries: { isError: boolean; data: unknown; refetch: () => unknown }[],
) {
  return {
    status: queries.some((q) => q.isError && q.data === undefined)
      ? ("failed" as const)
      : queries.some((q) => q.data === undefined)
        ? ("loading" as const)
        : ("ready" as const),
    retry: () => {
      for (const q of queries) if (q.isError) void q.refetch();
    },
  };
}

/** How an edit from the drawer reaches the server, for a new or old account. */
function useManage(today: string) {
  const change = useAccountChange();
  return (edit: AccountChange, account?: Account) => {
    const cents = (owed: boolean) =>
      owed && edit.value ? -edit.value : (edit.value ?? null);
    if (!account) {
      const kind = MANUAL[edit.kind ?? "Cash"];
      void change({
        title: `Added ${edit.name}`,
        send: () =>
          unwrap(
            api.POST("/api/v1/accounts", {
              body: {
                kind,
                name: edit.name,
                balanceCents: cents(kind === "loan"),
                asOf: edit.date,
              },
            }),
          ),
      });
      return;
    }
    const { id } = account;
    const path = { id };
    const patch = (body: {
      userName?: string;
      hidden?: boolean;
      closed?: boolean;
    }) =>
      unwrap(api.PATCH("/api/v1/accounts/{id}", { params: { path }, body }));
    if (edit.action !== "Save") {
      const flag = {
        Hide: {
          body: { hidden: true },
          done: "Hidden",
          show: { hidden: true },
        },
        Show: {
          body: { hidden: false },
          done: "Shown",
          show: { hidden: false },
        },
        Close: {
          body: { closed: true },
          done: "Closed",
          show: { closedDate: today },
        },
        Reopen: {
          body: { closed: false },
          done: "Reopened",
          show: { closedDate: null },
        },
      };
      const { body, done, show } = flag[edit.action];
      void change({
        title: `${done} ${account.name}`,
        account: { id, edit: () => show },
        send: () => patch(body),
      });
      return;
    }
    // Both show at once; the value is sent after the name has been answered,
    // saved or refused.
    let renamed: Promise<unknown> = Promise.resolve();
    if (edit.name !== account.name) {
      let answered = () => {};
      renamed = new Promise<void>((resolve) => (answered = resolve));
      void change({
        title: `Renamed to ${edit.name}`,
        account: {
          id,
          edit: () => ({ userName: edit.name, displayName: edit.name }),
        },
        send: () => patch({ userName: edit.name }).finally(answered),
      });
    }
    const { date } = edit;
    if (!date) return;
    const balanceCents = cents(!!account.debt);
    void change({
      title: `Saved the value of ${edit.name}`,
      account: {
        id,
        // An older date doesn't move today's balance.
        edit: (a) =>
          !a.asOf || date >= a.asOf ? { balanceCents, asOf: date } : {},
      },
      send: () =>
        renamed.then(() =>
          unwrap(
            api.PUT("/api/v1/accounts/{id}/balances", {
              params: { path },
              body: { date, balanceCents },
            }),
          ),
        ),
    });
  };
}

const emptyProps = {
  groups: [],
  balance: null,
  assets: 0,
  debts: 0,
  delta: null,
  months: [],
  history: [],
  holdings: [],
  transactions: [],
  onCombine: () => {},
  combined: false,
} satisfies Partial<AccountsProps>;

export function AccountsScreen() {
  const [range, setRange] = useState<Range>("6 mo");
  const [combined, combine] = useState(false);
  const navigate = useNavigate();
  const status = useStatus();
  const today = status.data?.today;
  const manage = useManage(today ?? "");
  const groups = useGroups();
  const worth = useQuery({
    queryKey: ["net-worth", "now"],
    queryFn: () => unwrap(api.GET("/api/v1/net-worth")),
  });
  const history = useQuery({
    queryKey: ["net-worth", "history", today, range],
    enabled: !!today,
    placeholderData: keepPreviousData,
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/net-worth/history", {
          params: {
            query: { from: rangeStart(today!, range), interval: "month" },
          },
        }),
      ),
  });
  const holdings = useQuery({
    queryKey: ["holdings", combined],
    placeholderData: keepPreviousData,
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/holdings", {
          params: { query: { combined: combined ? "true" : "false" } },
        }),
      ),
  });
  const load = statusOf([status, groups, worth, history, holdings]);
  const all = (groups.data?.groups ?? []).flatMap((g) => g.items);
  const names = new Map(all.map((a) => [a.id, a.displayName]));
  const away = (a: ApiAccount) => a.hidden || !!a.closedDate;
  const change = history.data?.change;
  const points = history.data?.points ?? [];
  const listed = (a: ApiAccount) => present(a, today!);

  const ready: Partial<AccountsProps> =
    load.status !== "ready"
      ? {}
      : {
          groups: [
            ...(groups.data!.groups ?? []).map((g) => ({
              name: KINDS[g.kind] ?? g.kind,
              accounts: g.items
                .filter((a) => !away(a) && a.currency === "USD")
                .map(listed),
            })),
            {
              name: "Outside USD · not included",
              accounts: all
                .filter((a) => !away(a) && a.currency !== "USD")
                .map(listed),
            },
          ].filter((g) => g.accounts.length),
          away: all.filter(away).map(listed),
          balance: worth.data!.totalCents,
          assets: worth.data!.assetsCents,
          debts: worth.data!.debtsCents,
          notice: worth.data!.notice ?? undefined,
          delta: change?.cents ?? null,
          since: change?.fromDate,
          changes: change
            ? [
                ...Object.entries(change.byKind).map(([kind, cents]) => ({
                  label: KINDS[kind] ?? kind,
                  cents,
                })),
                ...(change.joinedCents
                  ? [
                      {
                        label: "Accounts first recorded",
                        cents: change.joinedCents,
                      },
                    ]
                  : []),
              ]
            : [],
          months: points.map((p) => p.date.slice(0, 7)),
          history: points.map((p) => p.totalCents),
          estimated: points.map((p) => p.estimated),
          holdings: holdings.data!.items.map((h) => ({
            id: h.id,
            name: h.name ?? "Unnamed security",
            detail:
              [h.ticker, !combined && names.get(h.accountId)]
                .filter(Boolean)
                .join(" · ") || undefined,
            value: h.valueCents,
            cost: h.costBasisCents,
            gain: h.gainCents,
            currency: h.currency === "USD" ? undefined : h.currency,
          })),
        };

  return (
    <Accounts
      {...emptyProps}
      {...ready}
      {...load}
      status={load.status === "ready" && !all.length ? "empty" : load.status}
      title="Accounts"
      range={range}
      onRange={(v) => setRange(v as Range)}
      onAccount={(a) =>
        void (
          a &&
          navigate({
            to: "/accounts/$accountId",
            params: { accountId: a.id },
          })
        )
      }
      onManage={manage}
      combined={combined}
      onCombine={combine}
      today={today ?? ""}
    />
  );
}

export function AccountScreen() {
  const { accountId: id } = useParams({ from: "/accounts/$accountId" });
  // Another account starts again, with its own drawer and range.
  return <OneAccount key={id} id={id} />;
}

function OneAccount({ id }: { id: string }) {
  const [range, setRange] = useState<Range>("6 mo");
  const navigate = useNavigate();
  const status = useStatus();
  const today = status.data?.today;
  const manage = useManage(today ?? "");
  const account = useQuery({
    queryKey: [...keys.accounts, id],
    queryFn: () =>
      unwrap(api.GET("/api/v1/accounts/{id}", { params: { path: { id } } })),
    retry: false,
  });
  const found = !!account.data;
  const investment = account.data?.kind === "investment";
  const history = useQuery({
    queryKey: ["balances", id, today, range],
    enabled: !!today && found,
    placeholderData: keepPreviousData,
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/accounts/{id}/balances", {
          params: {
            path: { id },
            query: { from: rangeStart(today!, range), interval: "month" },
          },
        }),
      ),
  });
  const holdings = useQuery({
    queryKey: ["holdings", id],
    enabled: found,
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/holdings", {
          params: { query: { accountId: id } },
        }),
      ),
  });
  const rows = useQuery({
    queryKey: [...keys.transactions, "account", id],
    enabled: found,
    queryFn: () =>
      unwrap(
        api.GET("/api/v1/transactions", {
          params: { query: { accounts: id, limit: 12 } },
        }),
      ),
  });
  const categories = useCategories();
  const moves = useInfiniteQuery({
    queryKey: ["investment-transactions", id],
    enabled: investment,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }): Promise<Trades> =>
      unwrap<Trades>(
        api.GET("/api/v1/investment-transactions", {
          params: {
            query: { accountId: id, limit: 10, cursor: pageParam },
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

  const back = () => void navigate({ to: "/accounts" });
  const missing =
    account.error instanceof Error &&
    "status" in account.error &&
    account.error.status === 404;
  const load = statusOf([
    status,
    account,
    history,
    holdings,
    rows,
    categories,
    ...(investment ? [moves] : []),
  ]);

  if (missing)
    return (
      <div className="grid justify-items-start gap-3">
        <h1 tabIndex={-1} data-route-heading="" className="text-title">
          No such account
        </h1>
        <p className="text-ink-2">It may have been removed.</p>
        <Link to="/accounts" className={buttonClass()}>
          Back to Accounts
        </Link>
      </div>
    );

  const shown =
    account.data && today ? present(account.data, today) : undefined;
  let ready: Partial<AccountsProps> = {};
  if (load.status === "ready") {
    const points = history.data!.items;
    const change = history.data!.change;
    const foreign = shown!.currency;
    const txns: Txn[] = rows.data!.items.map((t) => ({
      id: t.id,
      date: t.date,
      merchant: t.merchant,
      about: t.bankNote ?? undefined,
      amountCents: t.amountCents,
      account: shown!.name,
      category: categories.data!.byId.get(t.categoryId ?? "") ?? null,
      pending: t.pending,
      excluded: t.excluded,
      needsReview: t.needsReview,
      transfer: t.type === "transfer",
      income: t.type === "income",
    }));
    const trades = (moves.data?.pages ?? []).flatMap((page) => page.items);
    ready = {
      balance: account.data!.balanceCents,
      delta: change?.cents ?? null,
      since: change?.fromDate,
      months: points.map((p) => p.date.slice(0, 7)),
      history: points.map((p) => p.balanceCents),
      estimated: points.map((p) => p.estimated),
      holdings: holdings.data!.items.map((h) => ({
        id: h.id,
        name: h.name ?? "Unnamed security",
        detail: h.ticker ?? undefined,
        value: h.valueCents,
        cost: h.costBasisCents,
        gain: h.gainCents,
        currency: h.currency === "USD" ? undefined : h.currency,
      })),
      // The ledger writes dollars, so other currencies get plain rows.
      transactions: foreign ? [] : txns,
      activity: investment
        ? {
            title: "Investment activity",
            rows: trades.map((t) => ({
              id: t.id,
              title: [
                t.action && t.action[0]!.toUpperCase() + t.action.slice(1),
                t.securityName?.toLowerCase() === t.action
                  ? null
                  : t.securityName,
              ]
                .filter(Boolean)
                .join(" · "),
              date: t.date,
              amount: t.amountCents,
            })),
            more: moves.hasNextPage
              ? () => void moves.fetchNextPage()
              : undefined,
          }
        : foreign
          ? {
              title: "Account activity",
              rows: txns.map((t) => ({
                id: t.id,
                title: t.merchant,
                date: t.date,
                amount: t.amountCents,
              })),
            }
          : undefined,
      allTransactions:
        investment && !txns.length ? undefined : (
          <Link
            to="/transactions"
            search={{ accounts: id } as never}
            className={buttonClass() + " justify-self-start"}
          >
            Search these in Transactions
          </Link>
        ),
    };
  }

  return (
    <Accounts
      {...emptyProps}
      {...ready}
      {...load}
      title={shown?.name ?? "Account"}
      account={shown}
      range={range}
      onRange={(v) => setRange(v as Range)}
      onAccount={back}
      onManage={manage}
      today={today ?? ""}
    />
  );
}
