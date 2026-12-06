#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
export VITE_IDENTITY_PROVIDER=staging-local
export VITE_PUBLIC_APP_URL=https://nextcoop.tech
export VITE_TENANT_BASE_DOMAIN=nextcoop.tech
export VITE_TENANT_DOMAINS_ENABLED=true
export VITE_FIREBASE_API_KEY= VITE_FIREBASE_AUTH_DOMAIN= VITE_FIREBASE_PROJECT_ID= VITE_FIREBASE_APP_ID=
export VITE_POSTHOG_KEY= VITE_POSTHOG_HOST=
pnpm --filter @siskop/types build
pnpm --filter @siskop/mobile exec vite build --mode hostinger-staging
pnpm --filter @siskop/frontend exec vite build --mode hostinger-staging
node infra/tenant-web/package-member-app.mjs
node --input-type=module <<'JS'
import fs from 'node:fs';
if (!/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? '')) throw new Error('Exact staging commit required');
fs.writeFileSync('apps/frontend/dist/release.json', JSON.stringify({ commit: process.env.GITHUB_SHA,
  buildId: process.env.GITHUB_RUN_ID, environment: 'hostinger-staging' }) + '\n');
JS
