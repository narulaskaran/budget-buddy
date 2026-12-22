---
id: 42
title: 'HTTP compression, per-route web chunks and query defaults'
state: merged
depends: [12, 15, 17, 21, 50]
builder: claude-opus-5-6
verifier: gemini-4-neon
commit: 8057aae171486210dd0ed6674b2047265f8e7bfd
---

## Acceptance

- Compress HTTP responses in `apps/server/src/app.ts` (Brotli and gzip based on `Accept-Encoding`, with `Vary: Accept-Encoding`): pre-compressed or cached static JS/CSS/HTML assets and dynamic compression for JSON API payloads over 1 kB, while preserving CSP, `Cache-Control` and access-control headers
- Split `apps/web/src/router.tsx` off the single `apps/web/src/routes/screens.tsx` barrel so each screen route has its own lazy module chunk, preventing future screens (Items 10–26) from landing in one shared bundle on first load
- Configure TanStack Query defaults in `apps/web/src/main.tsx` for a self-hosted personal finance app (`staleTime: 60_000`, `gcTime: 600_000`, with mutations invalidating affected queries) so switching months does not refetch unchanged data. Refetch on focus stays, because syncs and agents change data too
- Measured over HTTP on the built app: initial JS + CSS transfer for `/` drops from 638 kB uncompressed today (1,165 kB with ECharts) to under 160 kB compressed (under 330 kB with ECharts); `Content-Encoding` is `br` or `gzip` on `/assets/*.js`, `/assets/*.css` and large `/api/v1/*` JSON responses; opening `/` loads zero route chunks for other screens; switching months back and forth within 60 seconds issues zero duplicate GET requests
- Every existing Playwright, CSP and security-header test passes without loosening any rule

## Settled while building

- The page now carries more than when the size target was set: 218 kB for `/` without ECharts and 384 kB with it, down from 1,346 kB. Three quarters of it is React, the router and Base UI. The test holds it under 230 kB and 180 kB
- Coming back to the window always asks again for what is on screen, whatever its age
