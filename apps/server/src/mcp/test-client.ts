// The official client, speaking to the app as an agent would.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createAgent, type Scope } from "@budget-buddy/db/agents";
import type { Db } from "@budget-buddy/db/database";
import type { App } from "../app.ts";

export type Row = Record<string, any>;
export type Caller = Awaited<ReturnType<typeof connect>>;
let made = 0;
export async function connect(to: App, store: Db, scope: Scope, name?: string) {
  const { agent, token } = createAgent(store, {
    name: name ?? `Agent ${++made}`,
    scope,
  });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (url, init) => {
        const sent = new Headers(init?.headers);
        sent.set("host", "localhost");
        return to.request(String(url), { ...init, headers: sent });
      },
    }),
  );
  const raw = async (tool: string, args: Row = {}) => {
    const result = await client.callTool({ name: tool, arguments: args });
    const [part] = result.content as { type: string; text: string }[];
    return { error: Boolean(result.isError), text: part!.text };
  };
  return {
    agent,
    token,
    client,
    raw,
    async ask(tool: string, args: Row = {}): Promise<Row> {
      const { error, text } = await raw(tool, args);
      if (error) throw Error(text);
      return JSON.parse(text);
    },
    /** Every page of a list. */
    async all(tool: string, list: string, args: Row = {}): Promise<Row[]> {
      const rows: Row[] = [];
      let cursor: string | undefined;
      do {
        const page = await this.ask(tool, { ...args, cursor });
        rows.push(...page[list]);
        cursor = page.next_cursor;
      } while (cursor);
      return rows;
    },
  };
}
