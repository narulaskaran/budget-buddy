import { getTableColumns, getTableName, is } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { expect, test } from "vitest";
import { PARTS } from "../src/exports.ts";
import * as schema from "../src/schema.ts";

/**
 * Columns a person would not want or must not have. A new column has to be
 * put in the export or here.
 */
const LEFT_OUT: Record<string, string[] | "all"> = {
  connections: [
    "environment",
    "itemId",
    "institutionId",
    "error",
    "consentExpiresAt",
  ],
  connection_slots: "all",
  link_sessions: "all",
  sync_cursors: "all",
  accounts: ["providerId"],
  securities: ["connectionId", "providerId"],
  investment_transactions: ["connectionId", "providerId", "payload"],
  provider_transactions: "all",
  category_provider_keys: "all",
  group_provider_keys: "all",
  transaction_provider_links: "all",
  // Worked out again from what is exported.
  transactions: [
    "merchantSource",
    "ruleType",
    "voided",
    "pendingTransactionId",
    "pendingAsk",
    "flags",
    "notesSource",
    "excludedSource",
    "reviewedSource",
    "inheritsCategory",
    "inheritedCategoryId",
    "inheritedExcluded",
    "pairCandidate",
    "hasSplits",
  ],
  transaction_splits: ["flagged", "paymentId"],
  transaction_tags: ["tagSource"],
  transfer_pairs: ["derived"],
  recurrings: [
    "expectedCreditCents",
    "shareOutSince",
    "priceChanged",
    "anchorDay",
    "anchorDay2",
  ],
  recurring_occurrences: ["categoryId"],
  rules: ["offReason"],
  ai_suggestions: "all",
  settings: ["epoch", "keyConfirmed"],
  audit_batches: "all",
  audit_log: "all",
  sync_clock: "all",
};

test("every column is in the JSON or left out on purpose", () => {
  for (const table of Object.values(schema)) {
    if (!is(table, SQLiteTable)) continue;
    const name = getTableName(table);
    const left = LEFT_OUT[name] ?? [];
    const part = PARTS.find((p) => getTableName(p.table) === name);
    if (left === "all") {
      expect(part, name).toBeUndefined();
      continue;
    }
    const always = part?.columns.includes("id")
      ? ["syncSeq", "deletedAt"]
      : ["id", "syncSeq", "deletedAt"];
    expect(
      [...(part?.columns ?? []), ...left, ...always].toSorted(),
      name,
    ).toEqual(Object.keys(getTableColumns(table)).toSorted());
  }
});
