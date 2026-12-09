#!/usr/bin/python3
"""Forced-command receiver for tested SISKOP main releases only."""
import base64
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen

import shutil
from urllib.parse import quote

REPO = 'PTIJK/siskop_v3'
ROOT = Path('/srv/nexcoop/production')


def get_json(token, path):
    request = Request('https://api.github.com/repos/' + REPO + path,
        headers={'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json', 'User-Agent': 'NexCoop-Production-Deploy/1.0'})
    with urlopen(request, timeout=30) as response:
        raw = response.read(2 * 1024 ** 2 + 1)
    if len(raw) > 2 * 1024 ** 2:
        raise ValueError('GitHub release proof exceeds its size limit')
    return json.loads(raw)


def validate_payload(data):
    expected = {'version', 'sha', 'run_id', 'attempt', 'actor', 'token', 'digest'}
    if not isinstance(data, dict) or set(data) != expected or data.get('version') != 1:
        raise ValueError('Unexpected release request')
    patterns = {'sha': '[a-f0-9]{40}', 'run_id': '[1-9][0-9]{0,19}', 'attempt': '[1-9][0-9]{0,5}',
        'actor': '[A-Za-z0-9_\\[\\]-]{1,100}', 'token': '[A-Za-z0-9_.-]{20,2048}',
        'digest': 'sha256:[a-f0-9]{64}'}
    if any(not isinstance(data[key], str) or not re.fullmatch(pattern, data[key]) for key, pattern in patterns.items()):
        raise ValueError('Invalid immutable release identity')


def verify_proof(data):
    validate_payload(data)
    run = get_json(data['token'], '/actions/runs/' + data['run_id'])
    if (run.get('head_sha') != data['sha'] or run.get('head_branch') != 'main' or run.get('event') != 'push'
            or run.get('path') != '.github/workflows/ci.yml' or run.get('status') != 'in_progress'
            or str(run.get('run_attempt')) != data['attempt']
            or run.get('head_repository', {}).get('full_name') != REPO
            or run.get('actor', {}).get('login', '').lower() != data['actor'].lower()):
        raise ValueError('Only this repository’s active main CI run may deploy')
    created = datetime.fromisoformat(run['created_at'].replace('Z', '+00:00'))
    if not 0 <= (datetime.now(timezone.utc) - created).total_seconds() <= 7200:
        raise ValueError('Release proof is stale')
    jobs = get_json(data['token'], '/actions/runs/' + data['run_id'] + '/attempts/' + data['attempt'] + '/jobs?per_page=100')
    verified = [job for job in jobs.get('jobs', []) if job.get('name') == 'verify']
    if len(verified) != 1 or verified[0].get('conclusion') != 'success':
        raise ValueError('The same main commit must pass CI verify before deployment')
    branch = get_json(data['token'], '/git/ref/heads/main')
    if branch.get('object', {}).get('sha') != data['sha']:
        raise ValueError('A newer main commit superseded this release')


def run(*args, timeout=180):
    return subprocess.check_output(args, cwd=ROOT, text=True, timeout=timeout)


def compose(*args):
    return run('docker', 'compose', '--env-file', 'compose.env', '--profile', 'application', *args)


def write_setting(path, key, value):
    lines = path.read_text().splitlines()
    keep = [line for line in lines if not line.startswith(key + '=')]
    new = path.with_suffix(path.suffix + '.deploy')
    new.write_text('\n'.join([*keep, key + '=' + value, '']))
    new.chmod(0o600)
    new.replace(path)


def probe(commit):
    headers = {'Host': 'nexkop.id', 'X-Forwarded-For': '192.0.2.42'}
    base = 'http://127.0.0.1:18085'
    with urlopen(Request(base + '/release.json', headers=headers), timeout=5) as response:
        if json.load(response).get('id') != commit:
            raise ValueError('Unexpected production release')
    with urlopen(Request(base + '/api/public/pricing', headers=headers), timeout=8) as response:
        if not json.load(response).get('data', {}).get('packages'):
            raise ValueError('Production database probe failed')
    with urlopen(Request(base + '/api/tenant-access/config', headers=headers), timeout=8) as response:
        config = json.load(response).get('data', {})
        if not config.get('localAccounts') or config.get('legacyFirebase') is not False:
            raise ValueError('Production must use native NexKop authentication')


def deploy(data):
    image = 'ghcr.io/ptijk/siskop-production@' + data['digest']
    runtime = ROOT / 'secrets/app.env'
    settings = ROOT / 'compose.env'
    web = ROOT / 'web'
    prior = ROOT / 'rollback/web-before-deploy'
    if prior.exists():
        raise ValueError('Review the retained web rollback before continuing')
    with tempfile.TemporaryDirectory(dir=ROOT / 'incoming') as temporary:
        folder = Path(temporary)
        config = folder / 'config.json'
        auth = base64.b64encode((data['actor'] + ':' + data['token']).encode()).decode()
        config.write_text(json.dumps({'auths': {'ghcr.io': {'auth': auth}}}))
        run('docker', '--config', temporary, 'pull', image, timeout=420)
        config.unlink()
        metadata = json.loads(run('docker', 'image', 'inspect', image))[0]
        if metadata['Config'].get('Labels', {}).get('org.opencontainers.image.revision') != data['sha']:
            raise ValueError('Image does not match the verified commit')

        candidate = folder / 'web'
        shutil.copytree(web, candidate, ignore=shutil.ignore_patterns('static'))
        container = run('docker', 'create', image).strip()
        try:
            for name in ['server.mjs', 'hostinger-production.mjs', 'static']:
                run('docker', 'cp', f'{container}:/app/infra/tenant-web/{name}', str(candidate / name))
        finally:
            run('docker', 'rm', container)
        candidate.chmod(0o755)
        if json.loads((candidate / 'static/release.json').read_text()).get('id') != data['sha']:
            raise ValueError('Image frontend has the wrong commit')

        if compose('ps', '-q', 'postgres').strip() != run('docker', 'inspect', '-f', '{{.Id}}', 'nexkop-hostinger-production-postgres-1').strip():
            raise ValueError('Production database container changed')
        run('systemctl', 'start', 'nexkop-production-backup.service', timeout=900)
        password = quote((ROOT / 'secrets/postgres-migration').read_text().strip(), safe='')
        migration = folder / 'migration.env'
        migration.write_text(f'DATABASE_URL=postgresql://siskop_migration:{password}@postgres:5432/nexkop_production?connection_limit=1\n')
        try:
            run('docker', 'run', '--rm', '--pull=never', '--network', 'nexkop-hostinger-production_database',
                '--user', '1000:1000', '--read-only', '--tmpfs', '/tmp', '--cap-drop=ALL',
                '--security-opt=no-new-privileges', '--env-file', str(migration), image,
                'node', 'apps/backend/node_modules/prisma/build/index.js', 'migrate', 'deploy',
                '--schema=apps/backend/prisma/schema.prisma', timeout=600)
        finally:
            migration.unlink()
        verify_proof(data)

        old_runtime = runtime.read_bytes()
        old_settings = settings.read_bytes()
        web.rename(prior)
        try:
            candidate.rename(web)
            write_setting(settings, 'NEXKOP_API_IMAGE', image)
            write_setting(runtime, 'SISKOP_RELEASE_ID', data['sha'])
            compose('up', '-d', '--no-deps', 'app')
            for _ in range(30):
                try:
                    probe(data['sha'])
                    break
                except (OSError, ValueError):
                    time.sleep(1)
            else:
                raise RuntimeError('Production release did not become healthy')
        except Exception:
            settings.write_bytes(old_settings)
            runtime.write_bytes(old_runtime)
            if web.exists():
                web.rename(folder / 'failed-web')
            prior.rename(web)
            compose('up', '-d', '--no-deps', 'app')
            raise
        shutil.rmtree(prior)
    return {'commit': data['sha'], 'digest': data['digest']}


def main():
    os.umask(0o077)
    raw = sys.stdin.buffer.read(16385)
    if len(raw) > 16384 or os.environ.get('SSH_ORIGINAL_COMMAND'):
        raise ValueError('Only the fixed JSON deployment protocol is accepted')
    data = json.loads(raw)
    with (ROOT / 'incoming/deploy.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        verify_proof(data)
        print(json.dumps(deploy(data)))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        raise SystemExit('Production deployment stopped: ' + type(error).__name__) from None
