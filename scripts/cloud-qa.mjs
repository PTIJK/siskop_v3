import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function qaEnvironment(directory, port, mode = 'dev') {
  // dotenv must never fill missing QA settings from an operator's production .env.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_.*|TMPDIR|TMP|TEMP|.*_PROXY|.*_proxy|NO_PROXY|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|LD_LIBRARY_PATH|NPM_CONFIG_.*|npm_config_.*|pnpm_config_.*|PNPM_HOME)$/.test(key)));
  return {
    ...env,
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres@127.0.0.1:${port}/nexcoop_cloud_${mode === 'test' ? 'test' : 'qa'}`,
    JWT_SECRET: randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    DOTENV_CONFIG_PATH: path.join(directory, 'empty.env'),
    FIREBASE_PROJECT_ID: 'demo-nexcoop-cloud',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9109',
    FIREBASE_ACCOUNT_PROVISIONING_ENABLED: 'false',
    SISKOP_CLOUD_QA: '1',
    SISKOP_CLOUD_QA_OUTPUT: path.join(directory, 'accounts.json'),
    PRICING_V2_ENFORCEMENT: mode === 'test' ? 'off' : 'on',
    TENANT_DOMAINS_ENABLED: 'false',
    TENANT_DOMAIN_RENAME_ENABLED: 'false',
    TENANT_LOGIN_SELECTION_ENABLED: 'false',
    TENANT_SWITCHING_ENABLED: 'false',
    PUBLIC_APP_URL: 'http://localhost:3000',
    CORS_ORIGIN: 'http://localhost:3000,http://localhost:3002',
    BIND_HOST: '127.0.0.1', PORT: '3001', LOG_LEVEL: 'warn',
    STORAGE_DRIVER: 'local', STORAGE_PATH: path.join(directory, 'uploads'),
    RESEND_API_KEY: '', RESEND_FROM_EMAIL: '', XENDIT_SECRET_KEY: '', XENDIT_WEBHOOK_TOKEN: '',
    SISKOP_HOSTING: '', SCHEDULER_SECRET: '', GOOGLE_APPLICATION_CREDENTIALS: '',
    VITE_FIREBASE_PROJECT_ID: 'demo-nexcoop-cloud',
    VITE_FIREBASE_API_KEY: 'emulator-only', VITE_FIREBASE_AUTH_DOMAIN: 'localhost',
    VITE_FIREBASE_APP_ID: 'demo-nexcoop-cloud',
    VITE_FIREBASE_AUTH_EMULATOR_URL: 'http://127.0.0.1:9109',
    VITE_PUBLIC_APP_URL: 'http://localhost:3000', VITE_PUBLIC_APP_HOST: 'localhost',
    VITE_TENANT_BASE_DOMAIN: 'localhost', VITE_POSTHOG_KEY: '', VITE_SPLINE_SCENE_URL: '',
    SITE_URL: '', PRICING_API_URL: '', PUPPETEER_SKIP_DOWNLOAD: 'true'
  };
}

export async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function main() {
  const mode = process.argv[2];
  if (!['dev', 'test'].includes(mode)) throw new Error('Usage: node scripts/cloud-qa.mjs dev|test [backend test files]');
  const bin = process.env.SISKOP_TEST_POSTGRES_BIN || execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  if (!/^postgres \(PostgreSQL\) 17\./.test(execFileSync(path.join(bin, 'postgres'), ['--version'], { encoding: 'utf8' })))
    throw new Error('Install PostgreSQL 17 or set SISKOP_TEST_POSTGRES_BIN to its bin directory.');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexcoop-cloud-'));
  fs.chmodSync(directory, 0o700);
  const env = qaEnvironment(directory, await freePort(), mode);
  const data = path.join(directory, 'postgres');
  const children = new Set();
  let postgresStarted = false;
  let stopping = false;
  const run = async (command, args, options = {}) => {
    const child = spawn(command, args, { cwd: root, env, stdio: 'inherit', detached: true, ...options });
    children.add(child);
    try {
      await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`)));
      });
    } finally { children.delete(child); }
  };
  const pg = (name, args) => {
    const executable = path.join(bin, name);
    const options = { env: { ...env, PGHOSTADDR: '127.0.0.1', PGSSLMODE: 'disable', PGPASSFILE: '/dev/null' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
    return process.getuid?.() === 0
      ? execFileSync('runuser', ['-u', 'postgres', '--', executable, ...args], options)
      : execFileSync(executable, args, options);
  };
  const stop = () => {
    if (stopping) return;
    stopping = true;
    for (const child of children) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') console.error(error.message); }
    }
    if (postgresStarted) pg('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { stop(); process.exit(0); });
  try {
    fs.writeFileSync(env.DOTENV_CONFIG_PATH, '', { mode: 0o600 });
    fs.mkdirSync(data);
    if (process.getuid?.() === 0) {
      // PostgreSQL refuses root; only this freshly created data directory changes owner.
      fs.chmodSync(directory, 0o711);
      const uid = Number(execFileSync('id', ['-u', 'postgres'], { encoding: 'utf8' }));
      const gid = Number(execFileSync('id', ['-g', 'postgres'], { encoding: 'utf8' }));
      fs.chownSync(data, uid, gid);
    }
    pg('initdb', ['-D', data, '-U', 'postgres', '--auth=trust', '--no-locale', '--encoding=UTF8']);
    pg('pg_ctl', ['-D', data, '-l', path.join(data, 'server.log'), '-w', 'start', '-o', `-h 127.0.0.1 -p ${new URL(env.DATABASE_URL).port} -c unix_socket_directories=`]);
    postgresStarted = true;
    pg('createdb', ['-h', '127.0.0.1', '-p', new URL(env.DATABASE_URL).port, '-U', 'postgres', new URL(env.DATABASE_URL).pathname.slice(1)]);
    await run('pnpm', ['--filter', '@siskop/backend', 'exec', 'prisma', 'migrate', 'deploy']);
    if (mode === 'test') {
      const tests = process.argv.slice(3);
      await run('pnpm', ['--filter', '@siskop/backend', 'exec', 'vitest', 'run', ...(tests.length ? tests : [
        'tests/workspace-setup.test.ts', 'tests/trial-access.test.ts', 'tests/excel-apply-routes.test.ts', 'tests/first-transaction-mapping.test.ts'
      ])]);
      return;
    }
    // Fail before opening services if another local QA session already owns these ports.
    for (const port of [3000, 3001, 3002, 9109]) {
      const server = net.createServer();
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
      await new Promise(resolve => server.close(resolve));
    }
    const config = path.join(directory, 'firebase.json');
    fs.writeFileSync(config, JSON.stringify({ emulators: {
      auth: { host: '127.0.0.1', port: 9109 }, ui: { enabled: false },
      hub: { host: '127.0.0.1', port: await freePort() },
      logging: { host: '127.0.0.1', port: await freePort() }, singleProjectMode: true
    } }));
    const services = [];
    const start = (command, args, options) => {
      const result = run(command, args, options);
      // A dead service must stop the session rather than leave a misleading ready state.
      result.catch(error => { if (!stopping) { console.error(error.message); stop(); process.exitCode = 1; } });
      services.push(result);
    };
    const ready = async (url) => {
      for (let attempt = 0; attempt < 100 && !stopping; attempt++) {
        try { if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return; } catch { /* Wait for the service's first response. */ }
        await new Promise(resolve => setTimeout(resolve, 300));
      }
      throw new Error(`Service did not become ready: ${url}`);
    };
    start('firebase', ['emulators:start', '--only', 'auth', '--project', env.FIREBASE_PROJECT_ID, '--config', config], { cwd: directory });
    await ready('http://127.0.0.1:9109/');
    await run('pnpm', ['--filter', '@siskop/backend', 'exec', 'tsx', 'scripts/seed-cloud-qa.ts']);
    start('pnpm', ['--filter', '@siskop/backend', 'exec', 'tsx', 'src/main.ts']);
    await ready('http://127.0.0.1:3001/health');
    for (const workspace of ['@siskop/frontend', '@siskop/mobile'])
      start('pnpm', ['--filter', workspace, 'exec', 'vite', '--host', '127.0.0.1', '--strictPort'], { env: { ...env, NODE_ENV: 'development' } });
    await ready('http://127.0.0.1:3000');
    await ready('http://127.0.0.1:3002/anggota/login');
    console.log(`\nCloud QA ready: http://localhost:3000\nSynthetic logins: ${env.SISKOP_CLOUD_QA_OUTPUT}\nData is disposable. Ctrl+C stops this session.\n`);
    await Promise.race(services);
  } finally {
    stop();
    if (mode === 'test') fs.rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
