// Categories an agent suggests. One waits in To Review until a person answers,
// and changes no total before that. Answering is an ordinary edit: `edit`
// settles the suggestion in the same batch, so that Undo brings it back.
import { randomUUIDv7 } from "node:crypto";
import { edit, type Mutation } from "./audit.ts";
import { write, type Db } from "./database.ts";
import { VISIBLE } from "./filters.ts";
import { categoryTypes, fits } from "./category-types.ts";

/** Why an agent's category is refused. Only the user changes a type. */
export const OTHER_TYPE =
  "that category is for another type; list_categories says which";

export type Suggestion = {
  categoryId: string;
  reason: string | null;
  /** The name of the agent's token. */
  agent: string;
};

/** Live suggestions among these transactions. */
export function suggestionsFor(db: Db, ids: readonly string[]) {
  const rows = db
    .prepare(
      `SELECT s.transaction_id id, s.category_id categoryId, s.reason,
 coalesce(m.label,'An agent') agent
 FROM ai_suggestions s JOIN categories c ON c.id=s.category_id
 LEFT JOIN mcp_tokens m ON m.id=s.agent_id
 WHERE s.deleted_at IS NULL AND s.decision='suggested' AND c.deleted_at IS NULL
 AND s.transaction_id IN (SELECT value FROM json_each(?)) ORDER BY s.id`,
    )
    .all(JSON.stringify(ids)) as (Suggestion & { id: string })[];
  return new Map(rows.map(({ id, ...suggestion }) => [id, suggestion]));
}

export type Proposal = {
  transactionId: string;
  categoryId: string;
  reason: string;
};
export type Proposed = {
  batch: string | null;
  suggested: string[];
  skipped: { transactionId: string; why: string }[];
};

/** Never writes over what a person chose or has already looked at. */
export function suggestCategories(
  db: Db,
  agentId: string,
  proposals: readonly Proposal[],
): Proposed {
  return write(db, () => {
    const rowOf = db.prepare(
      `SELECT t.category_id categoryId, t.category_source source, t.reviewed,
 t.pending, t.type, EXISTS(SELECT 1 FROM transaction_splits x
  WHERE x.transaction_id=t.id AND x.deleted_at IS NULL) split
 FROM transactions t WHERE t.id=? AND ${VISIBLE}`,
    );
    const openOf = db.prepare(
      `SELECT id, category_id categoryId, reason, agent_id agentId
 FROM ai_suggestions
 WHERE transaction_id=? AND deleted_at IS NULL AND decision='suggested'`,
    );
    const types = categoryTypes(db);
    const changes: Mutation[] = [];
    const suggested: string[] = [];
    const skipped: Proposed["skipped"] = [];
    const seen = new Set<string>();
    for (const { transactionId, categoryId, reason } of proposals) {
      const skip = (why: string) => skipped.push({ transactionId, why });
      if (seen.has(transactionId)) {
        skip("listed twice");
        continue;
      }
      seen.add(transactionId);
      const row = rowOf.get(transactionId) as
        | {
            categoryId: string | null;
            source: string;
            reviewed: number;
            pending: number;
            type: string | null;
            split: number;
          }
        | undefined;
      const open = openOf.all(transactionId) as {
        id: string;
        categoryId: string;
        reason: string | null;
        agentId: string | null;
      }[];
      if (!row) skip("no such transaction");
      else if (row.pending) skip("still pending; suggest once it has posted");
      else if (row.split) skip("split across categories by hand");
      else if (row.type === "transfer") skip("a transfer has no category");
      else if (!fits(types, categoryId, row.type)) skip(OTHER_TYPE);
      else if (row.categoryId && row.source === "user")
        skip("the user chose its category");
      else if (row.reviewed) skip("already reviewed");
      else if (row.categoryId === categoryId) skip("already in that category");
      else if (open.some((s) => s.agentId !== agentId))
        skip("another agent's suggestion is waiting");
      else if (
        open.some((s) => s.categoryId === categoryId && s.reason === reason)
      )
        skip("already suggested");
      else {
        for (const { id } of open)
          changes.push({
            entity: "ai_suggestions",
            rowId: id,
            field: "deleted_at",
            value: new Date().toISOString(),
          });
        changes.push({
          entity: "ai_suggestions",
          rowId: randomUUIDv7(),
          create: {
            transaction_id: transactionId,
            category_id: categoryId,
            reason,
            agent_id: agentId,
          },
        });
        suggested.push(transactionId);
      }
    }
    const batch = changes.length
      ? edit(db, { actor: "agent", actorId: agentId }, changes)
      : null;
    return { batch, suggested, skipped };
  });
}
