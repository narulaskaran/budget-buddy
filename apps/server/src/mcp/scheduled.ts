// Charges that are known to be coming, such as a utility bill from an email:
// listing them, scheduling one, and saying what happened to it. Scheduling
// takes the amount and the date of something that has not happened yet. It
// never changes what a bank said, and every change can be undone.
import { z } from "zod";
import { listScheduled, type ScheduledView } from "@budget-buddy/db/scheduled";
import {
  ScheduledError,
  cancelScheduled,
  reconcileWith,
  scheduleCharge,
  updateScheduled,
  type Scheduled,
} from "@budget-buddy/db/scheduled-edits";
import type { Tool, ToolContext } from "./index.ts";
import {
  ToolError,
  brief,
  clip,
  dollars,
  paged,
  reply,
  toCents,
} from "./reply.ts";

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "give a date as YYYY-MM-DD");
const id = z.string().min(1).max(100);

const asTool = <Shape extends z.ZodRawShape>(
  scope: "read" | "write",
  definition: {
    name: string;
    title: string;
    description: string;
    input: Shape;
    run: Tool<Shape>["run"];
  },
) => ({ ...definition, scope }) as unknown as Tool;

const actorOf = ({ agent }: ToolContext) => ({
  actor: "agent" as const,
  actorId: agent.id,
});

/** A refusal said to the agent, with the charge it is about. */
function refused<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof ScheduledError)
      throw new ToolError(
        error.id ? `${error.message} Its id is ${error.id}.` : error.message,
      );
    throw error;
  }
}

function row(c: ScheduledView, { names }: ToolContext) {
  return brief({
    id: c.id,
    merchant: c.merchant,
    amount: dollars(-c.amountCents),
    due: c.dueDate,
    state: c.state,
    days_late: c.daysLate,
    account: names.of("account", c.accountId),
    category: names.of("category", c.categoryId),
    bill: c.billName,
    note: clip(c.note, 300),
    matched_transaction: c.matched && {
      id: c.matched.transactionId,
      date: c.matched.date,
      amount: dollars(-c.matched.amountCents),
      merchant: clip(c.matched.merchant, 200),
    },
    maybe_these: c.possible.map((p) => ({
      transaction_id: p.transactionId,
      date: p.date,
      amount: dollars(-p.amountCents),
      merchant: clip(p.merchant, 200),
      same:
        p.why === "both" ? "amount and merchant" : p.why.replace("same-", ""),
    })),
  });
}

const STATES = {
  open: ["expected", "missed"],
  expected: ["expected"],
  missed: ["missed"],
  matched: ["matched"],
  cancelled: ["cancelled"],
  all: ["expected", "missed", "matched", "cancelled"],
} as const;

const list = asTool("read", {
  name: "scheduled_charges",
  title: "Charges that are coming",
  description:
    "Charges somebody scheduled ahead of time, soonest first. state: expected (on its way), missed (past its date and a few days' grace with nothing from the bank: tell the user), matched (the bank showed it) or cancelled. For a charge not matched, maybe_these are transactions that might be it. Amounts are what was charged, positive.",
  input: {
    state: z
      .enum(["open", "expected", "missed", "matched", "cancelled", "all"])
      .default("open")
      .describe("open is expected and missed."),
    cursor: z.string().max(500).optional(),
  },
  run(given, context) {
    const rows = listScheduled(context.db, context.today, {
      states: STATES[given.state],
    });
    const missed = rows.filter((c) => c.state === "missed").length;
    return paged(
      {
        today: context.today,
        ...(missed && {
          missed,
          note: "A missed charge never reached the bank. Tell the user, who can match it to a transaction or take it back.",
        }),
      },
      "charges",
      rows.map((c) => row(c, context)),
      given.cursor,
    );
  },
});

const say = (done: Scheduled, context: ToolContext, what: string) =>
  reply({
    ...(done.batch ? { change_id: done.batch } : {}),
    ...(done.already ? { note: "Nothing changed: it was already so." } : {}),
    what,
    charge: row(done.charge, context),
  });

const schedule = asTool("write", {
  name: "schedule_charge",
  title: "Schedule a charge that is coming",
  description:
    "Tell Budget Buddy about a charge that will happen, such as a utility bill whose email gives the amount and the day it is debited. Until the bank shows it, it takes from this month's free to spend and from its category's budget. When the transaction arrives it is matched by itself and counts as paid. If it never arrives the user is alerted, and scheduled_charges lists it as missed. merchant: use the name as the bank shows it (search_transactions on past charges tells you). amount: what will be charged, positive dollars. A bill that is already tracked (such as a monthly utility) is found by name, and the charge stands in for its usual estimate rather than adding to it. Sending the same charge again changes nothing. To change one, use update_scheduled_charge.",
  input: {
    merchant: z.string().trim().min(1).max(200),
    amount: z
      .number()
      .positive()
      .describe("Dollars that will be charged, such as 134.52."),
    due: day.describe("The day the bank takes it, YYYY-MM-DD."),
    category: z.string().min(1).max(200).optional().describe("Name or id."),
    account: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe("Name or id of the account it comes out of, when known."),
    bill: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe(
        "Id of the tracked bill this is the charge of, when it is not found by merchant.",
      ),
    note: z
      .string()
      .trim()
      .max(1000)
      .optional()
      .describe("Where you learned of it, for the user."),
  },
  run(given, context) {
    const { db, today, names } = context;
    const done = refused(() =>
      scheduleCharge(
        db,
        {
          merchant: given.merchant,
          amountCents: toCents(given.amount, "amount"),
          dueDate: given.due,
          categoryId: given.category
            ? names.id("category", given.category)
            : null,
          accountId: given.account ? names.id("account", given.account) : null,
          recurringId: given.bill ?? null,
          note: given.note ?? null,
        },
        actorOf(context),
        today,
      ),
    );
    return say(
      done,
      context,
      done.charge.state === "matched"
        ? "Scheduled, and the bank already shows it."
        : "Scheduled.",
    );
  },
});

const update = asTool("write", {
  name: "update_scheduled_charge",
  title: "Change a scheduled charge",
  description:
    "Change what was scheduled, such as a new amount or date when the bill is revised. Only what you give is changed. A charge that is already matched to a transaction can only get a new category or note.",
  input: {
    id,
    merchant: z.string().trim().min(1).max(200).optional(),
    amount: z.number().positive().optional().describe("Dollars, positive."),
    due: day.optional(),
    category: z.string().min(1).max(200).optional().describe("Name or id."),
    account: z.string().min(1).max(200).optional().describe("Name or id."),
    note: z.string().trim().max(1000).optional(),
  },
  run(given, context) {
    const { db, today, names } = context;
    const done = refused(() =>
      updateScheduled(
        db,
        given.id,
        {
          ...(given.merchant !== undefined && { merchant: given.merchant }),
          ...(given.amount !== undefined && {
            amountCents: toCents(given.amount, "amount"),
          }),
          ...(given.due !== undefined && { dueDate: given.due }),
          ...(given.category !== undefined && {
            categoryId: names.id("category", given.category),
          }),
          ...(given.account !== undefined && {
            accountId: names.id("account", given.account),
          }),
          ...(given.note !== undefined && { note: given.note }),
        },
        actorOf(context),
        today,
      ),
    );
    return say(done, context, "Changed.");
  },
});

const cancel = asTool("write", {
  name: "cancel_scheduled_charge",
  title: "Take back a scheduled charge",
  description:
    "Take back a charge that will not happen after all, so that it stops counting and is not reported missed. A charge already matched to a transaction cannot be taken back.",
  input: { id },
  run(given, context) {
    const done = refused(() =>
      cancelScheduled(context.db, given.id, actorOf(context), context.today),
    );
    return say(done, context, "Taken back.");
  },
});

const reconcile = asTool("write", {
  name: "reconcile_scheduled_charge",
  title: "Match a scheduled charge to a transaction",
  description:
    "Say which transaction a scheduled charge turned out to be, when it was not matched by itself because the bank named the merchant differently or took another amount. The charge then counts as paid, at what the bank took. maybe_these in scheduled_charges lists likely ones. Only money going out can be matched, and one transaction settles one charge.",
  input: { id, transaction_id: id },
  run(given, context) {
    const done = refused(() =>
      reconcileWith(
        context.db,
        given.id,
        given.transaction_id,
        actorOf(context),
        context.today,
      ),
    );
    return say(done, context, "Matched.");
  },
});

export const SCHEDULED_READ_TOOLS: Tool[] = [list];
export const SCHEDULED_WRITE_TOOLS: Tool[] = [
  schedule,
  update,
  cancel,
  reconcile,
];
