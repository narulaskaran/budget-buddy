import {
  sqliteTable,
  text,
  integer,
  real,
  check,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { categories, connections, sessions, transactions } from "./schema.ts";
// Changed rows waiting to be typed, filled by triggers (migration 0002).
export const typingQueue = sqliteTable("typing_queue", {
  transactionId: text("transaction_id"),
  accountId: text("account_id"),
  merchant: text(),
  date: text(),
  amountCents: integer("amount_cents"),
});
export const keys = sqliteTable("key_check", { digest: text().primaryKey() });
export const access = sqliteTable("access_tokens", {
  connectionId: text("connection_id")
    .primaryKey()
    .references(() => connections.id, { onDelete: "restrict" }),
  ciphertext: text().notNull(),
});
export const intents = sqliteTable("exchange_intents", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => sessions.id, { onDelete: "restrict" }),
  ciphertext: text().notNull(),
  createdAt: text("created_at").notNull(),
});
export const tokens = sqliteTable(
  "mcp_tokens",
  {
    id: text()
      .primaryKey()
      .default(sql`(uuid7())`),
    hash: text().notNull().unique(),
    scope: text().notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    lastUsed: text("last_used"),
    label: text(),
    /** A revoked token stays, so that what it did keeps its name. */
    revokedAt: text("revoked_at"),
  },
  () => [
    check(
      "valid_id",
      sql`length(id)=36 and id glob '????????-????-7???-[89ab]???-????????????' and length(replace(id,'-',''))=32 and id not glob '*[^0-9a-f-]*'`,
    ),
    check("valid_scope", sql`scope in ('read','suggest','write')`),
  ],
);
/** The one mailbox payment emails are read from. */
export const mailbox = sqliteTable(
  "mailbox",
  {
    id: integer().primaryKey(),
    address: text().notNull(),
    /** Google's client and the key to the mailbox, encrypted. */
    ciphertext: text().notNull(),
    connectedAt: text("connected_at").notNull(),
    checkedAt: text("checked_at"),
    /** When the newest email read was received, in milliseconds. */
    readTo: integer("read_to"),
    /** Emails that said they were from Venmo but had no valid signature. */
    unsigned: integer().notNull().default(0),
    error: text(),
    signInAgain: integer("sign_in_again", { mode: "boolean" })
      .notNull()
      .default(false),
  },
  () => [check("one_mailbox", sql`id=1`)],
);
/** What payment emails said. The emails themselves are not kept. */
export const payments = sqliteTable(
  "venmo_payments",
  {
    id: text()
      .primaryKey()
      .default(sql`(uuid7())`),
    messageId: text("message_id").notNull().unique(),
    paymentId: text("payment_id").unique(),
    kind: text().notNull(),
    person: text(),
    note: text(),
    amountCents: integer("amount_cents").notNull(),
    source: text().notNull(),
    at: text().notNull(),
    date: text().notNull(),
    /** What the user picked for it before it had a transaction of its own. */
    categoryId: text("category_id"),
    /** What it is in the Venmo account. A transfer to the bank has none. */
    transactionId: text("transaction_id")
      .unique()
      .references(() => transactions.id),
    /** What it was for, as far as the app can tell. */
    foundCategoryId: text("found_category_id"),
  },
  () => [
    check("valid_kind", sql`kind in ('paid','received','cash-out')`),
    check("valid_source", sql`source in ('bank','balance')`),
    check(
      "valid_amount",
      sql`typeof(amount_cents)='integer' and amount_cents>0`,
    ),
  ],
);
export const paymentMatches = sqliteTable("venmo_matches", {
  transactionId: text("transaction_id")
    .primaryKey()
    .references(() => transactions.id, { onDelete: "cascade" }),
  /** Null once the user has said that it is none of them. */
  paymentId: text("payment_id")
    .unique()
    .references(() => payments.id, { onDelete: "cascade" }),
  chosen: integer({ mode: "boolean" }).notNull().default(false),
  /** The name given to the row, and the bank's own to put back. */
  name: text(),
  bankName: text("bank_name"),
  /** Both from before payments had transactions of their own. Not used. */
  categoryId: text("category_id"),
  filed: integer({ mode: "boolean" }).notNull().default(false),
});
/** The one address that is told when something goes wrong. */
export const webhook = sqliteTable(
  "webhook",
  {
    id: integer().primaryKey(),
    /** The address without its query, which can hold a key. */
    shown: text().notNull(),
    /** The whole address and the signing secret, encrypted. */
    ciphertext: text().notNull(),
    connectedAt: text("connected_at").notNull(),
  },
  () => [check("one_webhook", sql`id=1`)],
);
/** What the webhook is told: one open row for each thing that is wrong now. */
export const webhookEvents = sqliteTable(
  "webhook_events",
  {
    id: text()
      .primaryKey()
      .default(sql`(uuid7())`),
    /** What it is about, as `charge:<id>` or `connection:<id>`. */
    subject: text().notNull(),
    type: text().notNull(),
    data: text().notNull(),
    createdAt: text("created_at").notNull(),
    /** Not sent before this, in milliseconds. */
    dueAt: integer("due_at").notNull(),
    attempts: integer().notNull().default(0),
    error: text(),
    sentAt: text("sent_at"),
    /** It is no longer wrong, so the next time is a new event. */
    closedAt: text("closed_at"),
  },
  (t) => [
    uniqueIndex("one_open_event")
      .on(t.subject)
      .where(sql`closed_at is null`),
  ],
);

/** There once learning from the person's own categories has been turned on. */
export const classifier = sqliteTable(
  "classifier",
  {
    id: integer().primaryKey(),
    enabled: integer({ mode: "boolean" }).notNull(),
    /** The sync clock when it last learned. A different one means news. */
    seq: integer(),
    learnedAt: text("learned_at"),
    /** How many types and categories a person has taught it. */
    typeLabels: integer("type_labels").notNull().default(0),
    categoryLabels: integer("category_labels").notNull().default(0),
  },
  () => [check("one_classifier", sql`id=1`)],
);
const guess = {
  transactionId: text("transaction_id")
    .primaryKey()
    .references(() => transactions.id, { onDelete: "restrict" }),
  type: text().notNull(),
  typeConfidence: real("type_confidence").notNull(),
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id, { onDelete: "restrict" }),
  categoryConfidence: real("category_confidence").notNull(),
};
/** What the classifier makes of each row nobody has looked at. */
export const guesses = sqliteTable(
  "guesses",
  {
    ...guess,
    /** Of the guessed type. A transfer needs none. */
    categoryId: text("category_id").references(() => categories.id, {
      onDelete: "restrict",
    }),
  },
  () => [check("valid_guess", sql`type in ('regular','income','transfer')`)],
);
/** First labels from a decision model, for the classifier to start from. */
export const guessSeeds = sqliteTable("guess_seeds", guess, () => [
  check("valid_seed", sql`type in ('regular','income','transfer')`),
]);
