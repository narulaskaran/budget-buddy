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
  return cents;
}

void typeErrors;
void client;
