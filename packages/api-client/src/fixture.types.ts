import createClient from "openapi-fetch";
import type { paths } from "./fixture.schema.ts";

const client = createClient<paths>();

async function requiredFields() {
  // @ts-expect-error path params are required
  await client.GET("/items/{id}", { params: { query: { q: "a" } } });
  // @ts-expect-error required query is required
  await client.GET("/items/{id}", { params: { path: { id: "1" } } });
  // @ts-expect-error required body is required
  await client.POST("/items/{id}", { params: { path: { id: "1" } } });
}

void requiredFields;
void client;
