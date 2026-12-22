# Server

Hono app with one access-rule seam, OpenAPI routes under `/api/v1`, and the web build.

## Adding a route

1. Define the route with `createRoute` in `src/app.ts` (or a file it imports). Put the path under `/api/v1`.
2. Validate query, path and body with Zod. Failed checks already return the shared error shape and name the field.
3. Read or write through helpers that take `db`. Money is integer cents. Lists that can grow take `cursor` and `limit` and return `{ items, nextCursor }`.
4. Register it with `app.openapi(route, handler)`. Do not add a second auth or Host check; the seam already wraps every path.
5. Run `node apps/server/src/openapi.ts` and commit `openapi/openapi.json`.
6. Add a test that the new rule fails when broken.

GET, HEAD and OPTIONS must not change data. Writes need a matching `Origin`. `/mcp` stays on its own branch of the seam.
