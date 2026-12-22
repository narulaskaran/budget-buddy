FROM node:24.24.0-bookworm-slim AS base
WORKDIR /app

# The manifests and the web app are the same on every processor, so they are
# prepared on the one doing the build.
FROM --platform=$BUILDPLATFORM node:24.24.0-bookworm-slim AS manifests
WORKDIR /app
COPY package.json pnpm-*.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/connectors/package.json packages/connectors/
COPY packages/domain/package.json packages/domain/
COPY packages/db/package.json packages/db/
COPY packages/api-client/package.json packages/api-client/

FROM manifests AS build
RUN corepack pnpm install --frozen-lockfile
COPY tsconfig.json .
COPY apps/web apps/web
COPY packages/api-client packages/api-client
COPY packages/domain packages/domain
RUN corepack pnpm build

FROM base AS production
COPY --from=manifests /app ./
RUN corepack pnpm install --prod --frozen-lockfile --filter '!@budget-buddy/web'

FROM base
ENV NODE_ENV=production LISTEN_HOST=0.0.0.0 DATA_DIR=/data BACKUP_DIR=/backups
RUN mkdir /data /backups && chown node:node /data /backups
COPY --from=production /app/ ./
COPY packages packages
COPY apps/server apps/server
COPY --from=build /app/apps/web/dist apps/web/dist
USER node
EXPOSE 8420
HEALTHCHECK --interval=10s --start-period=10s --start-interval=1s --timeout=3s \
 CMD ["node","-e","fetch('http://127.0.0.1:8420/healthz').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","apps/server/src/index.ts"]
