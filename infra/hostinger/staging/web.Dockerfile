FROM node:22-bookworm-slim
WORKDIR /app
COPY apps/frontend/dist/ static/
COPY infra/tenant-web/server.mjs infra/tenant-web/server.mjs
COPY infra/central-gateway/server.mjs infra/central-gateway/server.mjs
COPY infra/hostinger/staging/web.mjs infra/hostinger/staging/web.mjs
USER node
ENV NODE_ENV=production
CMD ["node", "infra/hostinger/staging/web.mjs"]
