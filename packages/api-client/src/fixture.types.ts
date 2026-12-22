import createClient from "openapi-fetch";

interface paths {
  "/items/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get: {
      parameters: {
        query: { q: string };
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody?: never;
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: { "application/json": { id: string } };
        };
      };
    };
    post: {
      parameters: {
        query?: never;
        header?: never;
        path: { id: string };
        cookie?: never;
      };
      requestBody: { content: { "application/json": { name: string } } };
      responses: {
        200: {
          headers: { [name: string]: unknown };
          content: { "application/json": { ok: boolean } };
        };
      };
    };
    put?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
}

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
