import { createClient } from "./index.ts";

const client = createClient();

async function typeErrors() {
  // @ts-expect-error unknown path
  await client.GET("/api/v1/missing");
  // @ts-expect-error wrong query type
  await client.GET("/api/v1/accounts", { params: { query: { limit: "10" } } });
  // @ts-expect-error status has no POST in the contract
  await client.POST("/api/v1/status", { body: {} });
  const status = await client.GET("/api/v1/status");
  // @ts-expect-error status has no balance
  const leaked: unknown = status.data?.balanceCents;
  void leaked;
  const accounts = await client.GET("/api/v1/accounts", {
    params: { query: { limit: 10 } },
  });
  const cents: number | null | undefined =
    accounts.data?.items[0]?.balanceCents;
  const analytics = await client.POST("/api/v1/analytics", {
    body: {
      kind: "query",
      measure: "spending",
      range: { last: 3, unit: "month" },
      groupBy: ["category", "month"],
      limit: 5,
    },
  });
  if (analytics.data?.kind === "query") {
    const total: number = analytics.data.total;
    const firstDim: string | undefined = analytics.data.groupBy[0];
    void total;
    void firstDim;
  }
  await client.POST("/api/v1/analytics", {
    body: {
      kind: "query",
      // @ts-expect-error invalid measure
      measure: "bogus",
      range: { last: 1, unit: "month" },
    },
  });
  await client.POST("/api/v1/analytics", {
    body: {
      kind: "query",
      measure: "spending",
      range: { last: 1, unit: "month" },
      // @ts-expect-error invalid groupBy element
      groupBy: ["bogus"],
    },
  });
  return cents;
}

void typeErrors;
void client;
