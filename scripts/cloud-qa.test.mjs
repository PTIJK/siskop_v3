import assert from 'node:assert/strict';
import test from 'node:test';
import { qaEnvironment, freePort } from './cloud-qa.mjs';

test('cloud QA ignores inherited production credentials and fixes all service targets to local demo services', () => {
  const names = ['DATABASE_URL', 'RESEND_API_KEY', 'XENDIT_SECRET_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'FIREBASE_PROJECT_ID', 'TENANT_DOMAINS_ENABLED', 'PGHOST', 'PGSERVICE', 'VITE_POSTHOG_KEY'];
  const before = Object.fromEntries(names.map(key => [key, process.env[key]]));
  try {
    for (const key of names) process.env[key] = 'production-sentinel';
    const env = qaEnvironment('/tmp/cloud-qa-test', 55435);
    assert.equal(env.DATABASE_URL, 'postgresql://postgres@127.0.0.1:55435/nexcoop_cloud_qa');
    assert.equal(env.FIREBASE_PROJECT_ID, 'demo-nexcoop-cloud');
    assert.equal(env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9109');
    assert.equal(env.TENANT_DOMAINS_ENABLED, 'false');
    for (const key of ['RESEND_API_KEY', 'XENDIT_SECRET_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'VITE_POSTHOG_KEY']) assert.equal(env[key], '');
    assert.equal(env.PGHOST, undefined);
    assert.equal(env.PGSERVICE, undefined);
    assert.equal(env.SISKOP_HOSTING, '');
    assert.equal(env.DOTENV_CONFIG_PATH, '/tmp/cloud-qa-test/empty.env');
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('separate QA runs receive different signing keys', () => {
  const first = qaEnvironment('/tmp/first', 55435);
  const second = qaEnvironment('/tmp/second', 55436);
  assert.notEqual(first.JWT_SECRET, first.JWT_REFRESH_SECRET);
  assert.notEqual(first.JWT_SECRET, second.JWT_SECRET);
});

test('keeps library and package-store paths needed by an unprivileged cloud installation', () => {
  const saved = { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, pnpm_config_store_dir: process.env.pnpm_config_store_dir };
  try {
    process.env.LD_LIBRARY_PATH = '/workspace/qa/pg/usr/lib/x86_64-linux-gnu';
    process.env.pnpm_config_store_dir = '/workspace/qa/pnpm-store';
    const env = qaEnvironment('/tmp/test', 55435);
    assert.equal(env.LD_LIBRARY_PATH, process.env.LD_LIBRARY_PATH);
    assert.equal(env.pnpm_config_store_dir, process.env.pnpm_config_store_dir);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('backend tests use an explicitly named test DB and the suite default enforcement mode', () => {
  const env = qaEnvironment('/tmp/test', 55435, 'test');
  assert.equal(new URL(env.DATABASE_URL).pathname, '/nexcoop_cloud_test');
  assert.equal(env.PRICING_V2_ENFORCEMENT, 'off');
  assert.equal(qaEnvironment('/tmp/dev', 55436).PRICING_V2_ENFORCEMENT, 'on');
});

test('allocates a loopback port for its own PostgreSQL cluster', async () => {
  const port = await freePort();
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
});
