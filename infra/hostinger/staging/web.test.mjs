import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStagingWeb } from './web.mjs';
const listen = s => new Promise(resolve => s.listen(0, '127.0.0.1', () => resolve(s.address().port)));
const request = (port, host, url, headers = {}) => new Promise((resolve, reject) => {
  http.get({ hostname: '127.0.0.1', port, path: url, headers: { host, ...headers } }, res => {
    let body = ''; res.on('data', chunk => { body += chunk; });
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
  }).on('error', reject);
});
test('staging serves both apps, signs central and tenant calls separately, and rejects other domains', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexcoop-staging-web-'));
  await fs.mkdir(path.join(dir, 'member-app'));
  await fs.writeFile(path.join(dir, 'index.html'), 'staff-ui');
  await fs.writeFile(path.join(dir, 'member-app/index.html'), 'member-ui');
  const api = http.createServer((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(req.headers)); });
  const apiPort = await listen(api);
  const web = createStagingWeb({ staticDir: dir, centralSecret: 'central-secret-12345678901234567890',
    tenantSecret: 'tenant-secret-123456789012345678901', release: { commit: 'tested' }, apiOrigin: `http://127.0.0.1:${apiPort}` });
  const port = await listen(web);
  try {
    assert.equal((await request(port, 'nextcoop.tech', '/login')).body, 'staff-ui');
    assert.equal((await request(port, 'demo.nextcoop.tech', '/anggota/login')).body, 'member-ui');
    assert.equal((await request(port, 'attacker.test', '/login')).status, 404);
    const root = await request(port, 'nextcoop.tech', '/api/public/pricing', { 'x-siskop-host': 'attacker.test' });
    const central = JSON.parse(root.body);
    assert.ok(central['x-siskop-central-signature']);
    assert.equal(central['x-siskop-host'], undefined);
    const tenant = JSON.parse((await request(port, 'demo.nextcoop.tech', '/api/workspace', { 'x-siskop-central-signature': 'forged' })).body);
    assert.equal(tenant['x-siskop-host'], 'demo.nextcoop.tech');
    assert.ok(tenant['x-siskop-signature']);
    assert.equal(tenant['x-siskop-central-signature'], undefined);
    assert.match(root.headers['x-robots-tag'], /noindex/);
  } finally {
    await Promise.all([new Promise(r => web.close(r)), new Promise(r => api.close(r))]);
    await fs.rm(dir, { recursive: true });
  }
});
