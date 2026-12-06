import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createTenantWeb } from '../../tenant-web/server.mjs';
import { createCentralGateway } from '../../central-gateway/server.mjs';

export function createStagingWeb({ staticDir, centralSecret, tenantSecret, edgeSecret, release, apiOrigin = 'http://127.0.0.1:8080' }) {
  if (edgeSecret !== undefined && edgeSecret.length < 32) throw new Error('Staging edge secret required');
  const clientIps = new WeakMap();
  const getClientIp = req => clientIps.get(req);
  // The paired containers share a network namespace; their upstream uses loopback.
  const options = { baseDomain: 'nextcoop.tech', apiOrigin, secret: tenantSecret, staticDir, production: false, release, getClientIp };
  const tenant = createTenantWeb(options);
  const centralStatic = createTenantWeb({ ...options, developmentCentralHost: 'nextcoop.tech' });
  const central = createCentralGateway({ apiOrigin, secret: centralSecret, development: true, getClientIp });
  const server = http.createServer((req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    const key = req.headers['x-siskop-edge-key'];
    const ip = req.headers['x-siskop-edge-client-ip'];
    if (key !== undefined || ip !== undefined) {
      if (!edgeSecret || typeof key !== 'string' || typeof ip !== 'string' || !isIP(ip) ||
          Buffer.byteLength(key) !== Buffer.byteLength(edgeSecret) ||
          !timingSafeEqual(Buffer.from(key), Buffer.from(edgeSecret))) {
        res.writeHead(403); res.end('Trusted staging edge required'); return;
      }
      clientIps.set(req, ip);
    }
    const host = req.headers.host?.toLowerCase();
    if (!host || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)?nextcoop\.tech$/.test(host)) {
      res.writeHead(404); res.end('Not found'); return;
    }
    const target = host === 'nextcoop.tech'
      ? /^\/(api|uploads)\//.test(req.url ?? '') ? central : centralStatic
      : tenant;
    target.emit('request', req, res);
  });
  return server;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.env.STAGING_EDGE_SECRET || process.env.STAGING_EDGE_SECRET.length < 32) throw new Error('Staging edge secret required');
  const staticDir = '/app/static';
  const release = JSON.parse(await readFile(path.join(staticDir, 'release.json'), 'utf8'));
  const server = createStagingWeb({ staticDir, centralSecret: process.env.CENTRAL_GATEWAY_SECRET,
    tenantSecret: process.env.TENANT_GATEWAY_SECRET, edgeSecret: process.env.STAGING_EDGE_SECRET, release });
  server.listen(8081, '0.0.0.0');
  process.on('SIGTERM', () => server.close());
}
