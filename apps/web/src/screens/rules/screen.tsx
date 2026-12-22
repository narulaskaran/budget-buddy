// The Rules screen on the server's data. The address says which rule is open,
// so a transaction can link to a rule made from it: /rules?from=<id>.
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo, useState } from "react";
import { ApiError } from "@budget-buddy/api-client";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, everyPage, keys, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { useAccounts, useCategories, useTags } from "@/lib/queries";
import { useSettled } from "@/lib/use-settled";
import { RuleEditor } from "./editor.tsx";
import { PreviewList, PreviewSkeleton, times } from "./preview.tsx";
import { Rules } from "./view.tsx";
import {
  draftFrom,
  emptyDraft,
  readDraft,
  ruleName,
  sentence,
  writeDraft,
  type Draft,
  type Names,
  type Preview,
  type Rule,
} from "./words.ts";

const listKey = [...keys.rules, "list"];

function useRules() {
  return useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) =>
      everyPage((cursor) =>
        unwrap(
          api.GET("/api/v1/rules", {
            signal,
            params: { query: { cursor, limit: 100 } },
          }),
        ),
      ),
  });
}
const useCounts = () =>
  useQuery({
    queryKey: [...keys.rules, "counts"],
    queryFn: async ({ signal }) => {
      const { items } = await unwrap(
        api.GET("/api/v1/rules/counts", { signal }),
      );
      return new Map(items.map(({ id, ...count }) => [id, count]));
    },
  });

/** What applying would do: of a draft, or with none of the rules as saved. */
function usePreview(rule: object | null | undefined) {
  return useQuery({
    queryKey: [...keys.rules, "preview", rule ?? "saved"],
    enabled: rule !== null,
    placeholderData: keepPreviousData,
    retry: (count, error) =>
      count < 2 && !(error instanceof ApiError && error.status < 500),
    queryFn: ({ signal }) =>
      unwrap(
        api.POST("/api/v1/rules/preview", { signal, body: { rule } as object }),
      ),
  });
}

export default function RulesScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as {
    rule?: string;
    from?: string;
    review?: string;
  };
  const client = useQueryClient();
  const changes = useChanges();
  const rules = useRules();
  const counts = useCounts();
  const behind = usePreview(undefined);
  const categories = useCategories();
  const accounts = useAccounts();
  const tags = useTags();

  const names: Names = useMemo(() => {
    const account = new Map(accounts.data?.map((a) => [a.id, a.name]));
    const tag = new Map(tags.data?.map((t) => [t.id, t.name]));
    return {
      category: (id) => categories.data?.byId.get(id)?.name,
      account: (id) => account.get(id),
      tag: (id) => tag.get(id),
    };
  }, [categories.data, accounts.data, tags.data]);
  const category = useCallback(
    (id: string) => categories.data?.byId.get(id) ?? null,
    [categories.data],
  );

  const open = (next: Record<string, string>) =>
    void navigate({ to: "/rules", search: next as never, resetScroll: false });
  const close = () => open({});

  /** Shows a change to the list at once; returns how to take it back. */
  const patch = (next: (list: Rule[]) => Rule[]) => () => {
    const before = client.getQueryData<Rule[]>(listKey);
    client.setQueryData<Rule[]>(listKey, (list) => list && next(list));
    return () => client.setQueryData(listKey, before);
  };

  function applyToHistory(preview: Preview) {
    void changes.run({
      title: `Updated ${times(preview.count)}`,
      apply: () => () => {},
      send: () =>
        unwrap(
          api.POST("/api/v1/rules/apply", { body: { token: preview.token } }),
        ),
    });
  }

  function save(draft: Draft, rule: Rule | undefined, history?: Preview) {
    const { conditions, actions } = writeDraft(draft);
    if (!conditions) return;
    const { stop } = draft;
    const definition = {
      name: ruleName(sentence({ conditions, actions, stop }, names)),
      conditions,
      actions,
      stop,
    };
    const shown: Rule = {
      id: "new",
      priority: Number.MAX_SAFE_INTEGER,
      enabled: true,
      ...rule,
      ...definition,
      offReason: null,
    };
    void changes.run({
      title: rule ? "Rule changed" : "Rule added",
      apply: patch((list) =>
        rule
          ? list.map((r) => (r.id === rule.id ? shown : r))
          : [...list, shown],
      ),
      send: () =>
        rule
          ? unwrap(
              api.PATCH("/api/v1/rules/{id}", {
                params: { path: { id: rule.id } },
                body: definition,
              }),
            )
          : unwrap(api.POST("/api/v1/rules", { body: definition })),
    });
    // The writes go in order, so this finds the rule saved. Had anything else
    // changed since the preview, the server refuses and nothing is updated.
    if (history) applyToHistory(history);
    close();
  }

  function remove(rule: Rule) {
    void changes.run({
      title: "Rule deleted",
      apply: patch((list) => list.filter((r) => r.id !== rule.id)),
      send: () =>
        unwrap(
          api.DELETE("/api/v1/rules/{id}", {
            params: { path: { id: rule.id } },
          }),
        ),
    });
    close();
  }

  const needed = [rules, categories, accounts, tags];
  const failed = needed.some((q) => q.isError && q.data === undefined);
  const loading = needed.some((q) => q.data === undefined);
  const list = rules.data ?? [];
  const editing = search.rule
    ? list.find((rule) => rule.id === search.rule)
    : undefined;
  return (
    <>
      <Rules
        status={
          failed
            ? "failed"
            : loading
              ? "loading"
              : list.length
                ? "ready"
                : "empty"
        }
        retry={() => {
          for (const q of needed) if (q.isError) void q.refetch();
        }}
        rules={list.map((rule) => ({
          id: rule.id,
          pieces: sentence(rule, names),
          enabled: rule.enabled,
          offReason: rule.offReason,
          counts: counts.data?.get(rule.id),
        }))}
        category={category}
        behind={behind.data?.count ?? 0}
        onNew={() => open({ rule: "new" })}
        onOpen={(id) => open({ rule: id })}
        onBehind={() => open({ review: "1" })}
        onSwitch={(id, enabled) =>
          void changes.run({
            title: enabled ? "Rule switched on" : "Rule switched off",
            apply: patch((all) =>
              all.map((rule) =>
                rule.id === id ? { ...rule, enabled, offReason: null } : rule,
              ),
            ),
            send: () =>
              unwrap(
                api.PATCH("/api/v1/rules/{id}", {
                  params: { path: { id } },
                  body: { enabled },
                }),
              ),
          })
        }
        onOrder={(ids) =>
          void changes.run({
            title: "Order changed",
            apply: patch((all) =>
              [...all].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)),
            ),
            send: () =>
              unwrap(api.PUT("/api/v1/rules/order", { body: { ids } })),
          })
        }
      />
      {!loading && (search.rule === "new" || search.from || editing) && (
        <Editing
          key={search.rule ?? search.from}
          rule={editing}
          from={search.from}
          names={names}
          choices={{
            categories: categories.data!.categories,
            accounts: accounts.data!,
            tags: tags.data!,
          }}
          onClose={close}
          onSave={(draft, history) => save(draft, editing, history)}
          onDelete={editing && (() => remove(editing))}
        />
      )}
      <Drawer
        open={search.review === "1"}
        title="Bring the past in line"
        description="What the rules above would change on transactions already here."
        onOpenChange={(next) => !next && close()}
      >
        {behind.data ? (
          <div className="grid gap-5">
            <PreviewList preview={behind.data} names={names} />
            {behind.data.count > 0 && (
              <Button
                variant="primary"
                onClick={() => {
                  applyToHistory(behind.data);
                  close();
                }}
              >
                Update {times(behind.data.count)}
              </Button>
            )}
          </div>
        ) : (
          <PreviewSkeleton />
        )}
      </Drawer>
    </>
  );
}

function Editing({
  rule,
  from,
  onClose,
  ...rest
}: {
  rule?: Rule;
  /** The transaction to make a rule from. */
  from?: string;
  names: Names;
  choices: Parameters<typeof RuleEditor>[0]["choices"];
  onClose: () => void;
  onSave: (draft: Draft, history?: Preview) => void;
  onDelete?: () => void;
}) {
  const source = useQuery({
    queryKey: [...keys.transactions, "one", from],
    enabled: !!from,
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/v1/transactions/{id}", {
          signal,
          params: { path: { id: from! } },
        }),
      ),
  });
  return (
    <Drawer
      open
      title={rule ? "Edit rule" : "New rule"}
      description={
        source.data &&
        `Made from ${source.data.merchant}. Change what you like.`
      }
      onOpenChange={(next) => !next && onClose()}
    >
      {from && source.isError ? (
        <ErrorState
          title="Couldn’t open that transaction"
          onRetry={() => void source.refetch()}
        >
          It may be gone. You can still start a rule from scratch.
        </ErrorState>
      ) : from && !source.data ? (
        <PreviewSkeleton />
      ) : (
        <Form
          initial={() =>
            rule
              ? readDraft(rule)
              : source.data
                ? draftFrom(source.data)
                : emptyDraft()
          }
          rule={rule}
          {...rest}
        />
      )}
    </Drawer>
  );
}

function Form({
  initial,
  rule,
  names,
  choices,
  onSave,
  onDelete,
}: {
  initial: () => Draft;
  rule?: Rule;
  names: Names;
  choices: Parameters<typeof RuleEditor>[0]["choices"];
  onSave: (draft: Draft, history?: Preview) => void;
  onDelete?: () => void;
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState(initial);
  // The same rule written twice is one question; the server is asked once the
  // typing pauses.
  const asked = useMemo(() => {
    const { conditions, actions } = writeDraft(draft);
    return conditions
      ? JSON.stringify({
          ...(rule && { id: rule.id }),
          conditions,
          actions,
          stop: draft.stop,
        })
      : "";
  }, [draft, rule]);
  const settled = useSettled(asked, 250);
  const preview = usePreview(settled ? (JSON.parse(settled) as object) : null);
  const current = asked === settled;
  return (
    <RuleEditor
      draft={draft}
      onChange={setDraft}
      enabled={rule?.enabled ?? true}
      names={names}
      choices={choices}
      preview={preview.data}
      looking={!current || preview.isPlaceholderData || preview.isFetching}
      problem={
        current && preview.isError
          ? preview.error instanceof ApiError && preview.error.status < 500
            ? preview.error.message
            : "Couldn’t look for matches. Check your connection and try again."
          : undefined
      }
      onCreateTag={async (name) => {
        try {
          const tag = (await unwrap(
            api.POST("/api/v1/tags", { body: { name } }),
          )) as { id: string; name: string };
          client.setQueryData<{ id: string; name: string }[]>(
            keys.tags,
            (list) => list && [...list, tag],
          );
          return tag.id;
        } catch {
          notify("Couldn’t add that tag", undefined, "Try again in a moment.");
          return null;
        }
      }}
      onSave={(history) => onSave(draft, history ? preview.data : undefined)}
      onDelete={onDelete}
    />
  );
}
