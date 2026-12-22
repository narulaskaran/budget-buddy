import { sqliteTable, text, integer, check } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { connections, sessions } from "./schema.ts";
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
