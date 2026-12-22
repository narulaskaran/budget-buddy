// How to connect an agent, ready to paste. docs/mcp.md says the same.
export type AgentApp = "claude" | "codex" | "cursor" | "other";
export interface Setup {
  /** Where it goes: a terminal, or a file to add to. */
  where: string;
  text: string;
}

const json = (server: object) =>
  JSON.stringify({ mcpServers: { "budget-buddy": server } }, null, 2);

/** `origin` is the address this page was opened on, which the agent can reach. */
export function setupFor(app: AgentApp, origin: string, token: string): Setup {
  const url = `${origin}/mcp`;
  const headers = { Authorization: `Bearer ${token}` };
  switch (app) {
    case "claude":
      return {
        where: "Run this in a terminal.",
        text: `claude mcp add --scope user --transport http budget-buddy ${url} --header "Authorization: Bearer ${token}"`,
      };
    case "codex":
      return {
        where: "Add this to ~/.codex/config.toml.",
        text: `[mcp_servers.budget-buddy]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }`,
      };
    case "cursor":
      return {
        where: "Put this in ~/.cursor/mcp.json.",
        text: json({ url, headers }),
      };
    default:
      return {
        where: "Most other agents take this in their MCP settings.",
        text: json({ type: "http", url, headers }),
      };
  }
}
