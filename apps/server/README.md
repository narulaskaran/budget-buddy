# Server

Hono app with one access-rule seam, OpenAPI routes under `/api/v1`, and the web build.

## Adding a route

1. Add `apps/server/src/routes/<name>.ts` that exports `register<Name>(app, deps)`. Put the path under `/api/v1`. Add one sorted line for that function in `src/routes.ts`.
2. Validate query, path and body with Zod. Failed checks already return the shared error shape and name the field.
3. Read or write through `packages/db/src/<name>.ts`. Money is integer cents. Lists that can grow take `cursor` and `limit` and return `{ items, nextCursor }`. Use the shared cursor helper so the sort key plus id stay stable. Pass `"desc"` when the sort key runs newest first, as transactions will.
4. Register the route with `app.openapi(route, handler)`. Do not add a second auth or Host check; the seam already wraps every path.
5. Run `node apps/server/src/openapi.ts` and commit `openapi/openapi.json` and `packages/api-client/src/schema.ts`. That command regenerates both files. The typed client reads the generated paths, so a new route needs no hand-written client method.
6. Add a test that the new rule fails when broken.

GET, HEAD and OPTIONS must not change data. Writes need a matching `Origin`. `/mcp` stays on its own branch of the seam.

`packages/db` keeps an explicit export list so `secrets`, `storage` and other secret-bearing modules stay off the API and export path. Add a new read helper as its own export; do not switch to a pattern export.

Write tests need an `Origin` that matches the request. A GET needs only an allowed `Host`.
