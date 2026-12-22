// Agents: one named token each. Only a hash is kept, so a token is shown once.
import { createHash, randomBytes } from "node:crypto";
import { write, type Db } from "./database.ts";

export const SCOPES = ["read", "suggest", "write"] as const;
export type Scope = (typeof SCOPES)[number];
export type Agent = {
  id: string;
  name: string;
  scope: Scope;
  /** ISO 8601. */
  createdAt: string;
  lastUsedAt: string | null;
};

const MOST_AGENTS = 50;
/** So that a token left in a file can be recognised for what it is. */
const PREFIX = "bb_";

export class AgentError extends Error {
  status: number;
  field?: string;
  constructor(status: number, message: string, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

const SELECT = `SELECT id, coalesce(label,'Agent') name, scope,
 created_at createdAt, last_used lastUsedAt
 FROM mcp_tokens WHERE revoked_at IS NULL`;

export const listAgents = (db: Db) =>
  db.prepare(`${SELECT} ORDER BY created_at, id`).all() as Agent[];

export function createAgent(db: Db, input: { name: string; scope: Scope }) {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name) throw new AgentError(400, "Enter a name.", "name");
  if (name.length > 40)
    throw new AgentError(400, "Keep the name to 40 characters.", "name");
  return write(db, () => {
    const agents = listAgents(db);
    if (agents.length >= MOST_AGENTS)
      throw new AgentError(400, "Remove an agent before adding another.");
    // The name is all that tells two agents' work apart.
    if (agents.some((a) => a.name.toLowerCase() === name.toLowerCase()))
      throw new AgentError(400, "Another agent has that name.", "name");
    const token = PREFIX + randomBytes(32).toString("base64url");
    const id = db
      .prepare(
        "INSERT INTO mcp_tokens(hash,scope,label,created_at) VALUES(?,?,?,?) RETURNING id",
      )
      .pluck()
      .get(hash(token), input.scope, name, new Date().toISOString()) as string;
    const agent = listAgents(db).find((a) => a.id === id)!;
    return { agent, token };
  });
}

/** Takes effect at once. The row stays, so that its past work keeps a name. */
export function revokeAgent(db: Db, id: string) {
  const { changes } = write(db, () =>
    db
      .prepare(
        "UPDATE mcp_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL",
      )
      .run(new Date().toISOString(), id),
  );
  if (!changes) throw new AgentError(404, "That agent does not exist.");
}

/** Reads only: a request may be turned away before anything is written. */
export const agentFor = (db: Db, token: string) =>
  db.prepare(`${SELECT} AND hash=?`).get(hash(token)) as Agent | undefined;

/** Notes the use, at most once a minute. */
export function agentUsed(db: Db, agent: Agent, now = new Date()) {
  if (agent.lastUsedAt && now.getTime() - Date.parse(agent.lastUsedAt) < 60_000)
    return;
  write(db, () =>
    db
      .prepare("UPDATE mcp_tokens SET last_used=? WHERE id=?")
      .run(now.toISOString(), agent.id),
  );
}
