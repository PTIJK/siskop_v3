import http from 'node:http';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createTenantWeb } from './server.mjs';

const env = process.env;
const firebaseDisabled = env.FIREBASE_AUTH_DISABLED === 'true';
const authConfigured = firebaseDisabled
  ? env.NEXKOP_LOCAL_ACCOUNTS_ENABLED === 'true' && env.STAFF_LOCAL_PASSWORD_ENABLED === 'true' &&
    env.FIREBASE_ACCOUNT_PROVISIONING_ENABLED !== 'true' && !env.STAFF_PASSWORD_MIGRATION_API_KEY &&
    !env.FIREBASE_PROJECT_ID && !env.GOOGLE_APPLICATION_CREDENTIALS
  : env.FIREBASE_PROJECT_ID === 'siskop-d0f8c' && Boolean(env.GOOGLE_APPLICATION_CREDENTIALS);
const database = new URL(env.DATABASE_URL ?? '');
const privateDatabase = database.protocol === 'postgresql:' && database.hostname === 'postgres' &&
  database.pathname === '/nexkop_production' && database.username === 'siskop_runtime';
if (env.NODE_ENV !== 'production' || env.SISKOP_HOSTING !== 'hostinger-production' ||
    env.PUBLIC_APP_URL !== 'https://nexkop.id' || env.TENANT_BASE_DOMAIN !== 'nexkop.id' ||
    env.TENANT_DOMAINS_ENABLED !== 'true' || env.FIREBASE_AUTH_EMULATOR_HOST || !privateDatabase ||
    !authConfigured || !env.SISKOP_RELEASE_ID ||
    [env.TENANT_GATEWAY_SECRET, env.JWT_SECRET, env.JWT_REFRESH_SECRET, env.SCHEDULER_SECRET].some(value => !value || value.length < 32) ||
    (env.STORAGE_DRIVER !== 'local' || env.STORAGE_PATH !== '/srv/uploads')) {
  throw new Error('Hostinger production runtime configuration is incomplete');
}
if (!firebaseDisabled) await access(env.GOOGLE_APPLICATION_CREDENTIALS);

const { createApp } = await import('../../apps/backend/dist/app.js');
const { db } = await import('../../apps/backend/dist/lib/db.js');
const { flushMetrics, startMetricsFlush } = await import('../../apps/backend/dist/modules/platform-dashboard/request-metrics.js');
const { staffLocalTotpEnabled } = await import('../../apps/backend/dist/modules/auth/staff-password-activation.js');
if (env.STAFF_LOCAL_PASSWORD_ENABLED === 'true' && !staffLocalTotpEnabled()) throw new Error('Staff authenticator key is required');
const staticDir = env.TENANT_STATIC_DIR ?? 'apps/frontend/dist';
const release = JSON.parse(await readFile(path.join(staticDir, 'release.json'), 'utf8'));
if (release.id !== env.SISKOP_RELEASE_ID) throw new Error('Frontend and API release do not match');

export const api = http.createServer(createApp());
api.listen(8080, '127.0.0.1');
const web = createTenantWeb({ baseDomain: 'nexkop.id', apiOrigin: 'http://127.0.0.1:8080',
  secret: env.TENANT_GATEWAY_SECRET, staticDir, release, hostinger: true });
export const gateway = http.createServer((req, res) => {
  // Only the local job runner can call the scheduler using the secret header.
  const pathname = (req.url ?? '').split('?')[0].toLowerCase();
  if (pathname === '/api/scheduler' || pathname.startsWith('/api/scheduler/')) {
    res.writeHead(404).end();
    return;
  }
  if ((pathname.startsWith('/api/') || pathname.startsWith('/uploads/')) && !req.headers['x-forwarded-for']) {
    res.writeHead(403).end();
    return;
  }
  web.emit('request', req, res);
});
gateway.listen(8081, '0.0.0.0');
startMetricsFlush();
process.on('SIGTERM', () => gateway.close(() => api.close(() => {
  void flushMetrics().finally(() => db.$disconnect()).finally(() => process.exit(0));
})));
