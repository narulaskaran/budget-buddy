// What an agent with the `write` scope can change. There is no tool for deleting
// anything the bank sent, for keys and tokens, or for linking a bank, and none
// changes an amount or a date the bank gave. The one amount and date an agent
// can give are those of a charge that has not happened yet (scheduled.ts).
import { createHash, randomUUIDv7 } from "node:crypto";
import { z } from "zod";
import { getActivity, listActivity } from "@budget-buddy/db/activity";
import {
  MOST_ROWS,
  changeTransactions,
  linkTransfer,
  unlinkTransfer,
  type AgentChanges,
} from "@budget-buddy/db/agent-edits";
import { listConnections } from "@budget-buddy/db/connections";
import { SIZES, listDashboards, pinNewView } from "@budget-buddy/db/dashboards";
import {
  RULE_FIELDS,
  RULE_OPERATORS,
  createRule,
  createRuleOverHistory,
  previewRules,
  sameRule,
  type RuleValues,
} from "@budget-buddy/db/rules";
import { undoBatch } from "@budget-buddy/db/transactions";
import { SHOWS } from "@budget-buddy/domain";
import type { Tool, ToolContext } from "./index.ts";
import type { Names } from "./names.ts";
import { ToolError, brief, clip, dollars, reply, toCents } from "./reply.ts";
import { SCHEDULED_WRITE_TOOLS } from "./scheduled.ts";
import { question, toQuestion } from "./tools.ts";

const tool = <Shape extends z.ZodRawShape>(definition: {
  name: string;
  title: string;
  description: string;
  input: Shape;
  run: Tool<Shape>["run"];
}) => ({ ...definition, scope: "write" as const }) as unknown as Tool;

const actorOf = ({ agent }: ToolContext) => ({
  actor: "agent" as const,
  actorId: agent.id,
});
const id = z.string().min(1).max(100);
const name = z.string().min(1).max(200);
const TYPES = ["regular", "income", "transfer"] as const;

/** Reasons first, each with the transactions it holds for. */
function grouped(skipped: AgentChanges["skipped"]) {
  const reasons = new Map<
    string,
    { what: string; why: string; ids: string[] }
  >();
  for (const { id, what, why } of skipped) {
    const key = what + why;
    const group = reasons.get(key) ?? { what, why, ids: [] };
    group.ids.push(id);
    reasons.set(key, group);
  }
  return [...reasons.values()].map(({ ids, ...rest }) => ({
    ...rest,
    count: ids.length,
    transaction_ids: ids.slice(0, 25),
  }));
}

const changeTool = tool({
  name: "change_transactions",
  title: "Categorise, note, tag and review",
  description: `Set the category, note or tags of transactions, or mark them reviewed: up to ${MOST_ROWS} transactions in a call, undone together. Only what you give is changed. Nothing the user chose, wrote or took back is replaced: those come back under skipped, with why. Sending the same call again changes nothing.`,
  input: {
    changes: z
      .array(
        z.strictObject({
          transaction_ids: z.array(id).min(1).max(MOST_ROWS),
          category: name.optional().describe("Name or id."),
          note: z
            .string()
            .trim()
            .min(1)
            .max(1000)
            .optional()
            .describe(
              "Replaces an agent's or a rule's note, never the user's.",
            ),
          add_tags: z.array(name).min(1).max(20).optional(),
          remove_tags: z.array(name).min(1).max(20).optional(),
          reviewed: z
            .literal(true)
            .optional()
            .describe("Takes them out of To Review."),
        }),
      )
      .min(1)
      .max(100),
    create_tags: z
      .boolean()
      .optional()
      .describe("Make tags in add_tags that do not exist yet."),
  },
  run({ changes, create_tags: createTags }, context) {
    const { db, names, agent } = context;
    const made = new Map<string, { id: string; name: string }>();
    const toAdd = (tag: string) => {
      const known = names.find("tag", tag);
      if (known) return known;
      if (!createTags)
        // Says which tags there are, or that the name is ambiguous.
        return names.id("tag", tag);
      const text = tag.trim().replace(/\s+/g, " ");
      if (!text || text.length > 80)
        throw new ToolError("add_tags: a tag's name has 1 to 80 characters.");
      const key = text.toLocaleLowerCase("en-US");
      const fresh = made.get(key) ?? { id: randomUUIDv7(), name: text };
      made.set(key, fresh);
      return fresh.id;
    };
    const asked = changes.map((change, i) => {
      if (
        !change.category &&
        !change.note &&
        !change.add_tags &&
        !change.remove_tags &&
        !change.reviewed
      )
        throw new ToolError(`changes[${i}]: say what to change.`);
      return {
        ids: change.transaction_ids,
        categoryId: change.category && names.id("category", change.category),
        note: change.note,
        addTags: change.add_tags?.map(toAdd),
        removeTags: names.ids("tag", change.remove_tags),
        reviewed: change.reviewed,
      };
    });
    const result = changeTransactions(db, agent.id, asked, [...made.values()]);
    return reply({
      change_id: result.batch,
      transactions_changed: result.count,
      changed: result.changed,
      ...(result.same && { already_so: result.same }),
      ...(result.skipped.length && { skipped: grouped(result.skipped) }),
    });
  },
});

const linkTool = tool({
  name: "link_transfer",
  title: "Link a transfer",
  description:
    "Say that money leaving one of the user's accounts is the same money arriving in another, so that neither side counts as spending or income. The amounts must be equal. Both sides that the bank marks as transfers are linked without this.",
  input: {
    out_id: id.describe("The transaction where money left."),
    in_id: id.describe("The transaction where it arrived."),
  },
  run({ out_id: outId, in_id: inId }, { db, agent }) {
    const { batch } = linkTransfer(db, agent.id, outId, inId);
    return reply(
      batch
        ? { change_id: batch, linked: true }
        : { change_id: null, linked: true, note: "They already were." },
    );
  },
});

const unlinkTool = tool({
  name: "unlink_transfer",
  title: "Unlink a transfer",
  description:
    "Take apart two transactions that are linked as a transfer but are not one. If they matched by themselves, say what at least one side really is, or they would link again.",
  input: {
    transaction_id: id.describe("Either side."),
    money_out_is: z
      .literal("spending")
      .optional()
      .describe("Leave out if it is still a transfer, to somewhere else."),
    money_in_is: z
      .enum(["income", "refund"])
      .optional()
      .describe("Leave out if it is still a transfer, from somewhere else."),
  },
  run(given, { db, agent }) {
    const { batch } = unlinkTransfer(db, agent.id, given.transaction_id, {
      out: given.money_out_is && "regular",
      in:
        given.money_in_is &&
        (given.money_in_is === "income" ? "income" : "regular"),
    });
    return reply(
      batch
        ? { change_id: batch, linked: false }
        : { change_id: null, linked: false, note: "It was not linked." },
    );
  },
});

// Rules.

const condition = z.strictObject({
  field: z
    .enum(RULE_FIELDS)
    .describe(
      "description is the bank's own text. amount is a size without a sign; direction says in or out.",
    ),
  op: z
    .enum(RULE_OPERATORS)
    .default("eq")
    .describe(
      "Text takes eq, contains, startsWith or matches (a regular expression). amount takes eq or between. The rest take eq.",
    ),
  value: z
    .union([z.string().max(500), z.number()])
    .optional()
    .describe(
      "Text, dollars for amount, an account's name or id, in or out for direction, or a type. Not for between.",
    ),
  min: z.number().min(0).optional().describe("Dollars, for between."),
  max: z.number().min(0).optional().describe("Dollars, for between."),
  not: z.boolean().optional().describe("Match what this does not."),
});

function toCondition(names: Names, given: z.output<typeof condition>) {
  const { field, op, value, min, max, not } = given;
  const wanted = () => {
    if (op === "between") {
      if (min === undefined && max === undefined)
        throw new ToolError("between takes min, max or both.");
      return {
        ...(min !== undefined && { minCents: toCents(min, "min") }),
        ...(max !== undefined && { maxCents: toCents(max, "max") }),
      };
    }
    if (value === undefined || min !== undefined || max !== undefined)
      throw new ToolError(`${field} ${op} takes a value.`);
    if (field === "amount") return toCents(Number(value), "value");
    if (field === "account") return names.id("account", String(value));
    return String(value);
  };
  return { field, op, value: wanted(), ...(not && { not }) };
}

const shownValues = (names: Names, v: RuleValues) => ({
  category: names.of("category", v.categoryId),
  merchant: clip(v.merchant, 100),
  note: clip(v.note, 100),
  type: v.type,
  excluded: v.excluded,
  reviewed: v.reviewed,
  tags: v.tagIds.map((tag) => names.of("tag", tag)).join(", ") || null,
});

const ruleTool = tool({
  name: "create_rule",
  title: "Create a rule",
  description: `Make a rule for transactions that match, now and in future. Two steps: call it without code to see what it would do, then again with the same arguments and the code you got. Later rules win over earlier ones. With apply_to_history it also changes past transactions, up to ${MOST_ROWS}. What the user chose is left alone.`,
  input: {
    name: z.string().trim().min(1).max(200).describe("Shown in Rules."),
    match: z
      .enum(["all", "any"])
      .default("all")
      .describe("Whether every condition has to hold, or one."),
    conditions: z.array(condition).min(1).max(20),
    set: z
      .strictObject({
        category: name.optional().describe("Name or id."),
        merchant: name.optional().describe("A cleaner name to show."),
        type: z
          .enum(TYPES)
          .optional()
          .describe("transfer is money between the user's own accounts."),
        tags: z.array(name).min(1).max(20).optional(),
        note: z.string().trim().min(1).max(1000).optional(),
        excluded: z
          .boolean()
          .optional()
          .describe("Leaves them out of spending and income totals."),
        reviewed: z.boolean().optional(),
      })
      .describe("What the rule sets. At least one."),
    apply_to_history: z.boolean().default(false),
    code: z
      .string()
      .max(100)
      .optional()
      .describe("From the preview. Leave out to preview."),
  },
  run(given, context) {
    const { db, names } = context;
    const { apply_to_history: history, set } = given;
    const list = given.conditions.map((c) => toCondition(names, c));
    const categoryId = set.category && names.id("category", set.category);
    const tags = names.ids("tag", set.tags);
    const definition = {
      name: given.name,
      conditions: given.match === "any" ? { any: list } : { all: list },
      actions: {
        ...(categoryId && { categoryId }),
        ...(set.type && { type: set.type }),
        ...(set.merchant && { merchant: set.merchant }),
        ...(tags && { tags }),
        ...(set.note && { note: set.note }),
        ...(set.excluded !== undefined && { excluded: set.excluded }),
        ...(set.reviewed !== undefined && { reviewed: set.reviewed }),
      },
    };
    if (!Object.keys(definition.actions).length)
      throw new ToolError("set: say what the rule should set.");
    const same = sameRule(db, definition);
    if (same?.live)
      return reply({
        change_id: null,
        rule_id: same.id,
        note: `There is already a rule that does this: "${same.name}".`,
      });
    if (same?.removedByUser)
      throw new ToolError(
        "The user removed a rule that does exactly this. They can add it again in Rules.",
      );

    // Refuses a rule that cannot work, too.
    const preview = previewRules(db, definition);
    const code = createHash("sha256")
      .update(JSON.stringify([preview.token, definition, history]))
      .digest("hex")
      .slice(0, 20);
    const others = preview.count - (preview.matchChanged ?? 0);
    if (given.code === undefined) {
      const changing = preview.sample.filter(
        (s) =>
          s.matched && JSON.stringify(s.before) !== JSON.stringify(s.after),
      );
      return reply({
        preview: true,
        matches: preview.matchCount,
        would_change: preview.matchChanged,
        left_alone_because_the_user_chose: preview.matchHeld,
        ...(history &&
          others && {
            other_rules_would_also_change: others,
          }),
        examples: changing.slice(0, 8).map((s) => {
          const before = shownValues(names, s.before);
          const after = shownValues(names, s.after);
          return {
            transaction_id: s.id,
            date: s.date,
            amount: dollars(s.amountCents),
            description: clip(s.description, 100),
            changes: Object.fromEntries(
              Object.entries(after).flatMap(([key, to]) => {
                const from = before[key as keyof typeof before];
                return from === to ? [] : [[key, { from, to }]];
              }),
            ),
          };
        }),
        ...(history && preview.count > MOST_ROWS
          ? {
              next: `Too many past transactions to change at once: ${preview.count}, and the limit is ${MOST_ROWS}. Preview again without apply_to_history, and the user can apply it to the past in Rules.`,
            }
          : {
              code,
              next: history
                ? "Nothing has changed. Send the same arguments with this code to make the rule and change the past transactions."
                : "Nothing has changed. Send the same arguments with this code to make the rule. It works from the next sync on, and leaves past transactions alone.",
            }),
      });
    }
    if (given.code !== code)
      throw new ToolError(
        "That code is not for this rule, or the data has changed since. Preview again without code.",
      );
    if (!history) {
      const { id: ruleId, batch } = createRule(
        db,
        definition,
        actorOf(context),
      );
      return reply({
        change_id: batch,
        rule_id: ruleId,
        transactions_changed: 0,
      });
    }
    if (preview.count > MOST_ROWS)
      throw new ToolError(
        `It would change ${preview.count} past transactions, and the limit is ${MOST_ROWS}. Leave out apply_to_history.`,
      );
    const made = createRuleOverHistory(
      db,
      definition,
      preview.token,
      actorOf(context),
    );
    return reply({
      change_id: made.batch,
      rule_id: made.id,
      transactions_changed: made.count,
    });
  },
});

const widgetTool = tool({
  name: "create_dashboard_widget",
  title: "Pin a chart to a dashboard",
  description:
    "Save a question as a chart, table or figure and pin it to one of the user's dashboards. It takes the same question as query, which is the way to try it first. A figure needs no group_by, and a line needs groups in time.",
  input: {
    name: z.string().trim().min(1).max(80).describe("The chart's heading."),
    show: z.enum(SHOWS),
    size: z.enum(SIZES).default("medium"),
    dashboard: name
      .optional()
      .describe(
        "Name or id. A name that does not exist makes a new one. The first dashboard when left out.",
      ),
    ...question,
  },
  run({ name: title, show, size, dashboard, ...asked }, context) {
    const { db, today, names } = context;
    const all = listDashboards(db, { limit: 200 }).items;
    const plain = (text: string) => text.trim().toLocaleLowerCase("en-US");
    const found =
      dashboard === undefined
        ? all[0]
        : (all.find((d) => d.id === dashboard) ??
          all.find((d) => plain(d.name) === plain(dashboard)));
    const { dashboard: on, batch } = pinNewView(
      db,
      {
        name: title,
        show,
        size,
        query: toQuestion(names, asked),
        dashboard: found
          ? { id: found.id }
          : { name: dashboard ?? "At a glance" },
      },
      today,
      actorOf(context),
    );
    return reply({
      change_id: batch,
      dashboard: on.name,
      ...(batch
        ? !found && { made_dashboard: true }
        : { note: "That chart is already there." }),
    });
  },
});

const PATIENCE_MS = 30_000;
const syncTool = tool({
  name: "sync_now",
  title: "Sync the banks",
  description:
    "Ask every connected bank for new transactions and balances. Budget Buddy does this by itself several times a day, so use it only when something recent is missing.",
  input: {},
  async run(_, { db, sync }) {
    if (!sync) throw new ToolError("Sync is not available right now.");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), PATIENCE_MS);
    });
    // Goes on by itself when it takes longer, and never fails as a whole.
    const done = await Promise.race([sync.sync(), late]);
    clearTimeout(timer);
    if (!done)
      return reply({
        finished: false,
        note: "Still going. New transactions show up when it is done.",
      });
    const bank = new Map(listConnections(db).map((c) => [c.id, c.name]));
    const failed = done.filter((report) => !report.ok);
    return reply({
      finished: true,
      banks_synced: done.length - failed.length,
      ...(failed.length && {
        not_synced: failed.map(
          (report) => bank.get(report.connectionId) ?? "A bank",
        ),
        next: "The user can see why in Connections.",
      }),
    });
  },
});

const historyTool = tool({
  name: "my_changes",
  title: "What you changed",
  description:
    "Your own changes, newest first, with what was before and after. Changes by the user or other agents are not listed. Use it to find the change_id for undo_change.",
  input: {
    change_id: id.optional().describe("Only this one, with up to 100 lines."),
    limit: z.number().int().min(1).max(20).default(10),
    cursor: z
      .string()
      .max(500)
      .optional()
      .describe("next_cursor from the call before."),
  },
  run({ change_id: changeId, limit, cursor }, { db, agent }) {
    const one = changeId === undefined ? undefined : getActivity(db, changeId);
    if (changeId !== undefined && one?.agent?.id !== agent.id)
      throw new ToolError("None of your changes has that change_id.");
    const page = one
      ? { items: [one], nextCursor: null }
      : listActivity(db, { by: agent.id, limit, cursor });
    return reply({
      changes: page.items.map((c) => {
        const lines = c.lines.slice(0, one ? 100 : 5);
        return brief({
          change_id: c.id,
          at: c.at,
          what: c.title,
          undone: c.undone,
          lines: lines.map((l) =>
            brief({
              about: clip(l.subject, 160),
              what: l.what,
              before: clip(l.before, one ? 60 : 120),
              after: clip(l.after, one ? 60 : 120),
            }),
          ),
          more_lines: Math.max(0, c.count - lines.length) || null,
        });
      }),
      ...(page.nextCursor && { next_cursor: page.nextCursor }),
    });
  },
});

const undoTool = tool({
  name: "undo_change",
  title: "Undo one of your changes",
  description:
    "Take back one of your own changes as a whole. What somebody has changed again since is left as it is and listed under left_alone. The user's and other agents' changes cannot be undone here.",
  input: { change_id: id },
  run({ change_id: changeId }, context) {
    const { db, today } = context;
    const activity = getActivity(db, changeId);
    if (activity?.agent?.id !== context.agent.id)
      throw new ToolError("None of your changes has that change_id.");
    if (activity.undone)
      return reply({ change_id: null, note: "It was already undone." });
    const { batch, skipped, left } = undoBatch(
      db,
      changeId,
      actorOf(context),
      today,
    );
    return reply({
      change_id: batch,
      undid: activity.title,
      ...(skipped.length && {
        left_alone: left.map(({ subject, what, why }) => ({
          about: clip(subject, 160),
          what,
          why,
        })),
      }),
    });
  },
});

export const WRITE_TOOLS: Tool[] = [
  changeTool,
  ruleTool,
  linkTool,
  unlinkTool,
  widgetTool,
  ...SCHEDULED_WRITE_TOOLS,
  syncTool,
  historyTool,
  undoTool,
];
