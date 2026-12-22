// The transaction filters as agents write them: names or ids, and dollars.
import { z } from "zod";
import { parseFilter, type Filter } from "@budget-buddy/db/filters";
import type { Names } from "./names.ts";
import { toCents } from "./reply.ts";

export const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "give a date as YYYY-MM-DD");

const MOST_NAMES = 100;
const names = (what: string) =>
  z
    .array(z.string().min(1).max(200))
    .min(1)
    .max(MOST_NAMES)
    .optional()
    .describe(what);

const one = {
  search: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Words in the merchant, bank description or note."),
  accounts: names("Account names or ids."),
  categories: names(
    'Category names or ids. "Uncategorized" for those without one.',
  ),
  groups: names("Category group names or ids."),
  tags: names("Tag names or ids. Any of them matches."),
  types: z
    .array(z.enum(["regular", "income", "transfer"]))
    .min(1)
    .optional()
    .describe(
      "regular is spending and refunds, income is money earned, and transfer is money between the user's own accounts.",
    ),
  min_amount: z
    .number()
    .optional()
    .describe(
      "Signed dollars. Money out is negative: charges over $100 are max_amount -100.",
    ),
  max_amount: z.number().optional().describe("Signed dollars."),
};
const Not = z
  .strictObject(one)
  .optional()
  .describe("The same filters, to leave out what matches each.");

export const filters = {
  ...one,
  pending: z
    .boolean()
    .optional()
    .describe("Only those not posted yet, or only those posted."),
  excluded: z
    .boolean()
    .optional()
    .describe("Only those the user left out of totals, or only those counted."),
  needs_review: z
    .boolean()
    .optional()
    .describe("Only those waiting in To Review, or only the rest."),
  not: Not,
};

type One = z.infer<z.ZodObject<typeof one>>;
export type Filters = One & {
  pending?: boolean;
  excluded?: boolean;
  needs_review?: boolean;
  not?: One;
};

function fields(names: Names, given: One) {
  const cents = (amount: number | undefined, name: string) =>
    amount === undefined ? undefined : toCents(amount, name);
  return {
    search: given.search,
    accounts: names.ids("account", given.accounts),
    categories: names.categories(given.categories),
    groups: names.ids("group", given.groups),
    tags: names.ids("tag", given.tags),
    types: given.types,
    minAmountCents: cents(given.min_amount, "min_amount"),
    maxAmountCents: cents(given.max_amount, "max_amount"),
  };
}

export function toFilter(
  names: Names,
  given: Filters & { from?: string; to?: string },
): Filter {
  const raw: Record<string, unknown> = {
    ...fields(names, given),
    from: given.from,
    to: given.to,
    pending: given.pending,
    excluded: given.excluded,
    needsReview: given.needs_review,
  };
  for (const [key, value] of Object.entries(fields(names, given.not ?? {})))
    raw["not" + key[0]!.toUpperCase() + key.slice(1)] = value;
  return parseFilter(
    Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined)),
  );
}

const units = z.enum(["day", "week", "month", "year"]);
export const range = z
  .union([
    z.strictObject({ from: day, to: day }),
    z.strictObject({
      last: z.number().int().min(1),
      unit: units,
      until: z
        .enum(["end", "today", "last"])
        .optional()
        .describe(
          "Where it stops. end (the default): the end of the current unit. today: today. last: the unit before the current one, so last 1 month is last month.",
        ),
    }),
  ])
  .describe(
    'Both days count. {"from":"2026-01-01","to":"2026-03-31"}, or calendar units ending now: {"last":1,"unit":"month"} is this month, and {"last":6,"unit":"month","until":"last"} is the six full months before it.',
  );
