import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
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


test('only authenticated edge IPs reach signed central and tenant assertions', async () => {
  const secret = 'x'.repeat(32), edgeSecret = 'e'.repeat(32);
  const api = http.createServer((req, res) => res.end(JSON.stringify(req.headers)));
  const apiPort = await listen(api);
  const web = createStagingWeb({ staticDir: '/unused', centralSecret: secret, tenantSecret: secret,
    edgeSecret, apiOrigin: `http://127.0.0.1:${apiPort}` });
  const port = await listen(web);
  try {
    for (const host of ['nextcoop.tech', 'demo.nextcoop.tech']) {
      const forged = JSON.parse((await request(port, host, '/api/test', {
        'x-forwarded-for': '192.0.2.99', 'x-siskop-client-ip': '192.0.2.99'
      })).body);
      assert.equal(forged['x-siskop-client-ip'], undefined);
      assert.equal(forged['x-forwarded-for'], undefined);
      for (const ip of ['192.0.2.1', '2001:db8::1']) {
        const headers = JSON.parse((await request(port, host, '/api/test', {
          'x-siskop-edge-key': edgeSecret, 'x-siskop-edge-client-ip': ip,
          'x-forwarded-for': '192.0.2.99', 'x-siskop-client-ip': '192.0.2.99'
        })).body);
        assert.equal(headers['x-siskop-client-ip'], ip);
        assert.equal(headers['x-siskop-edge-key'], undefined);
        assert.equal(headers['x-forwarded-for'], undefined);
        const central = host === 'nextcoop.tech';
        const time = headers[central ? 'x-siskop-central-time' : 'x-siskop-time'];
        const message = central ? ['central', time, 'GET', '/api/test', ip] : [time, 'GET', '/api/test', host, ip];
        assert.equal(headers[central ? 'x-siskop-central-signature' : 'x-siskop-signature'],
          createHmac('sha256', secret).update(message.join('\n')).digest('base64url'));
      }
    }
    for (const headers of [
      { 'x-siskop-edge-key': 'wrong', 'x-siskop-edge-client-ip': '192.0.2.1' },
      { 'x-siskop-edge-key': edgeSecret, 'x-siskop-edge-client-ip': '192.0.2.1, 192.0.2.2' },
      { 'x-siskop-edge-client-ip': '192.0.2.1' }, { 'x-siskop-edge-key': edgeSecret }
    ]) assert.equal((await request(port, 'nextcoop.tech', '/api/test', headers)).status, 403);
  } finally {
    await Promise.all([new Promise(r => web.close(r)), new Promise(r => api.close(r))]);
  }
});
