FROM node:22-bookworm-slim AS dependency-base
ENV PUPPETEER_SKIP_DOWNLOAD=true
WORKDIR /app
ARG OS_CACHE_EPOCH=manual
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install --global pnpm@11.19.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/types/package.json packages/types/
COPY packages/eslint-config/package.json packages/eslint-config/
COPY apps/backend/package.json apps/backend/tsconfig.json apps/backend/
COPY apps/backend/prisma/schema.prisma apps/backend/prisma/
FROM dependency-base AS dependencies
RUN pnpm --filter @siskop/backend... install --frozen-lockfile && pnpm --filter @siskop/backend db:generate

FROM dependencies AS build
COPY packages/types/ packages/types/
COPY packages/eslint-config/ packages/eslint-config/
COPY apps/backend/src/ apps/backend/src/
RUN pnpm --filter @siskop/types build && pnpm --filter @siskop/backend build
COPY apps/backend/prisma/ apps/backend/prisma/

FROM dependency-base AS production-dependencies
RUN pnpm --filter @siskop/backend... install --prod --frozen-lockfile && pnpm --filter @siskop/backend db:generate

FROM node:22-bookworm-slim AS api-runtime
ENV NODE_ENV=production PUPPETEER_SKIP_DOWNLOAD=true PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium PORT=8080
ARG OS_CACHE_EPOCH=manual
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates chromium fonts-liberation tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=production-dependencies /app/node_modules/ node_modules/
COPY --from=production-dependencies /app/apps/backend/node_modules/ apps/backend/node_modules/
COPY --from=build /app/packages/types/ packages/types/
COPY --from=build /app/apps/backend/dist/ apps/backend/dist/
COPY --from=build /app/apps/backend/package.json apps/backend/
COPY --from=build /app/apps/backend/prisma/ apps/backend/prisma/
USER node
# Execute compiled imports with plain Node, the same runtime Cloud Run uses.
RUN node --input-type=module -e "const { createApp } = await import('./apps/backend/dist/app.js'); createApp();"
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/backend/dist/hosting/main.js"]

FROM api-runtime AS hostinger-production
COPY infra/tenant-web/server.mjs infra/tenant-web/hostinger-production.mjs /app/infra/tenant-web/
COPY apps/frontend/dist/ /app/infra/tenant-web/static/
ARG RELEASE_COMMIT
RUN node -e 'const fs = require("node:fs"); const commit = process.argv[1]; if (!/^[a-f0-9]{40}$/.test(commit)) process.exit(1); fs.writeFileSync("/tmp/release.json", JSON.stringify({id: commit, commit, environment: "hostinger-production"}));' "$RELEASE_COMMIT"
USER root
RUN mv /tmp/release.json /app/infra/tenant-web/static/release.json
USER node

FROM api-runtime AS runtime
