FROM node:22-bookworm-slim AS dependency-base
ENV PUPPETEER_SKIP_DOWNLOAD=true
WORKDIR /app
ARG OS_CACHE_EPOCH=manual
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install --global pnpm@11.19.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/types/package.json packages/types/
COPY packages/db-migration/package.json packages/db-migration/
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
RUN pnpm --filter @siskop/backend... install --prod --frozen-lockfile
RUN --mount=from=dependencies,source=/app,target=/builder \
    PRISMA_GENERATE_SKIP_AUTOINSTALL=true node /builder/apps/backend/node_modules/prisma/build/index.js generate --schema=apps/backend/prisma/schema.prisma
# Prisma Client's locked optional peer can install the CLI even with --prod.
RUN rm -rf node_modules/.pnpm/prisma@* node_modules/.pnpm/@prisma+engines@* \
    && find node_modules/.pnpm apps/backend/node_modules -type l -name prisma -delete

FROM dependency-base AS migration-dependencies
RUN pnpm --filter @siskop/db-migration install --prod --frozen-lockfile

FROM node:22-bookworm-slim AS migration
ARG OS_CACHE_EPOCH=manual
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=migration-dependencies /app/node_modules/ node_modules/
COPY --from=migration-dependencies /app/packages/db-migration/node_modules/ packages/db-migration/node_modules/
COPY apps/backend/prisma/ apps/backend/prisma/
USER node
CMD ["node", "packages/db-migration/node_modules/prisma/build/index.js", "migrate", "deploy", "--schema=apps/backend/prisma/schema.prisma"]

FROM node:22-bookworm-slim AS staging-runtime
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

FROM staging-runtime AS api-runtime
COPY --from=migration /app/node_modules/ /migration/node_modules/
COPY --from=migration /app/packages/db-migration/node_modules/ /migration/packages/db-migration/node_modules/
USER root
RUN ln -s /migration/packages/db-migration/node_modules/prisma /app/apps/backend/node_modules/prisma
USER node

FROM api-runtime AS hostinger-production
COPY infra/tenant-web/server.mjs infra/tenant-web/hostinger-production.mjs /app/infra/tenant-web/
COPY apps/frontend/dist/ /app/infra/tenant-web/static/
ARG RELEASE_COMMIT
RUN node -e 'const fs = require("node:fs"); const commit = process.argv[1]; if (!/^[a-f0-9]{40}$/.test(commit)) process.exit(1); fs.writeFileSync("/tmp/release.json", JSON.stringify({id: commit, commit, environment: "hostinger-production"}));' "$RELEASE_COMMIT"
USER root
RUN mv /tmp/release.json /app/infra/tenant-web/static/release.json
USER node

FROM api-runtime AS runtime
