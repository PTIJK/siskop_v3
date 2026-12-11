#!/usr/bin/python3
"""Forced-command receiver for tested SISKOP staging releases only."""
import base64
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time
from urllib.request import Request, urlopen

import host

REPO = 'PTIJK/siskop_v3'
ROOT = host.ROOT


def get_json(token, path):
    request = Request('https://api.github.com/repos/' + REPO + path,
        headers={'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json', 'User-Agent': 'NexCoop-Staging-Deploy/1.0'})
    with urlopen(request, timeout=30) as response:
        raw = response.read(2 * 1024 ** 2 + 1)
    if len(raw) > 2 * 1024 ** 2:
        raise ValueError('GitHub release proof exceeds its size limit')
    return json.loads(raw)


def validate_payload(data):
    expected = {'version', 'sha', 'run_id', 'attempt', 'actor', 'token', 'api_digest', 'web_digest', 'migration_digest'}
    if not isinstance(data, dict) or set(data) != expected or data.get('version') != 2:
        raise ValueError('Unexpected release request')
    patterns = {'sha': '[a-f0-9]{40}', 'run_id': '[1-9][0-9]{0,19}', 'attempt': '[1-9][0-9]{0,5}',
        'actor': '[A-Za-z0-9_\\[\\]-]{1,100}', 'token': '[A-Za-z0-9_.-]{20,2048}',
        'api_digest': 'sha256:[a-f0-9]{64}', 'web_digest': 'sha256:[a-f0-9]{64}',
        'migration_digest': 'sha256:[a-f0-9]{64}'}
    if any(not isinstance(data[key], str) or not re.fullmatch(pattern, data[key]) for key, pattern in patterns.items()):
        raise ValueError('Invalid immutable release identity')


def verify_proof(data):
    validate_payload(data)
    run = get_json(data['token'], '/actions/runs/' + data['run_id'])
    if (run.get('head_sha') != data['sha'] or run.get('head_branch') != 'staging' or run.get('event') != 'push'
            or run.get('path') != '.github/workflows/ci.yml' or run.get('status') != 'in_progress'
            or str(run.get('run_attempt')) != data['attempt']
            or run.get('head_repository', {}).get('full_name') != REPO
            or run.get('actor', {}).get('login', '').lower() != data['actor'].lower()):
        raise ValueError('Only this repository’s active staging CI run may deploy')
    created = datetime.fromisoformat(run['created_at'].replace('Z', '+00:00'))
    if not 0 <= (datetime.now(timezone.utc) - created).total_seconds() <= 7200:
        raise ValueError('Release proof is stale')
    jobs = get_json(data['token'], '/actions/runs/' + data['run_id'] + '/attempts/' + data['attempt'] + '/jobs?per_page=100')
    verified = [job for job in jobs.get('jobs', []) if job.get('name') == 'verify']
    if len(verified) != 1 or verified[0].get('conclusion') != 'success':
        raise ValueError('The same staging commit must pass CI verify before deployment')
    branch = get_json(data['token'], '/git/ref/heads/staging')
    if branch.get('object', {}).get('sha') != data['sha']:
        raise ValueError('A newer staging commit superseded this release')


def env_file(path):
    return dict(line.split('=', 1) for line in path.read_text().splitlines() if line and not line.startswith('#'))


def image_run(image, args, env_path, mounts=()):
    return host.run(['docker', 'run', '--rm', '--network', host.NETWORK, '--user', '1000:1000', '--read-only',
        '--cap-drop=ALL', '--security-opt=no-new-privileges:true', '--memory=1g', '--cpus=1', '--pids-limit=128',
        '--tmpfs', '/tmp:size=128m,uid=1000,gid=1000,mode=1777', '--env-file', str(env_path),
        *[item for source, destination in mounts for item in ['--mount', 'type=bind,src=' + source + ',dst=' + destination + ',readonly']],
        image, 'node', *args], timeout=600)


def probe(expected_sha):
    info = json.loads(host.run(['docker', 'inspect', 'nexcoop-staging-api']))[0]
    if (info['Config'].get('Labels', {}).get('com.docker.compose.project') != host.PROJECT
            or info['HostConfig'].get('PortBindings') or set(info['NetworkSettings']['Networks']) != {host.NETWORK}):
        raise ValueError('Staging API isolation changed')
    values = dict(item.split('=', 1) for item in info['Config']['Env'] if '=' in item)
    if (values.get('SISKOP_RELEASE_ID') != expected_sha or values.get('IDENTITY_PROVIDER') != 'staging-local'
            or any(values.get(name) for name in ['FIREBASE_PROJECT_ID', 'GOOGLE_APPLICATION_CREDENTIALS', 'RESEND_API_KEY', 'XENDIT_SECRET_KEY'])):
        raise ValueError('Staging API release or credentials changed')
    import ipaddress
    address = ipaddress.ip_address(info['NetworkSettings']['Networks'][host.NETWORK]['IPAddress'])
    if address.version != 4 or not address.is_private:
        raise ValueError('Unexpected staging container address')
    if values.get('STAGING_MAIL_TOKEN'):
        network = json.loads(host.run(['docker', 'network', 'inspect', host.NETWORK]))[0]
        gateway = ipaddress.IPv4Address(network['IPAM']['Config'][0]['Gateway'])
        if not gateway.is_private or 'staging-mail-relay:' + str(gateway) not in info['HostConfig'].get('ExtraHosts', []):
            raise ValueError('Staging mail relay must use its private Docker gateway')
        with urlopen(f'http://{gateway}:8082/health', timeout=5) as response:
            if json.load(response) != {'status': 'ok', 'service': 'staging-mail-relay'}:
                raise ValueError('Staging mail relay is not ready')
    request = Request(f'http://{address}:8081/api/public/pricing', headers={'Host': 'nextcoop.tech'})
    with urlopen(request, timeout=10) as response:
        result = json.load(response)
    if not result.get('success') or not result.get('data', {}).get('packages'):
        raise ValueError('Staging database readiness failed')
    with urlopen(Request(f'http://{address}:8081/release.json', headers={'Host': 'nextcoop.tech'}), timeout=10) as response:
        release = json.load(response)
    if release.get('commit') != expected_sha or release.get('environment') != 'hostinger-staging':
        raise ValueError('Staging web and API versions differ')
    return str(address)


def deploy(data):
    host.validate()
    with (ROOT / 'state/deploy.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        verify_proof(data)
        api = 'ghcr.io/ptijk/siskop-staging-api@' + data['api_digest']
        web = 'ghcr.io/ptijk/siskop-staging-web@' + data['web_digest']
        migration_image = 'ghcr.io/ptijk/siskop-staging-migration@' + data['migration_digest']
        before = env_file(ROOT / 'compose.env')
        if (before.get('STAGING_API_IMAGE'), before.get('STAGING_WEB_IMAGE')) == (api, web):
            probe(data['sha'])
            host.backup(inside_deployment=True)
            return {'already_deployed': True, 'commit': data['sha']}
        if host.sql("SELECT count(*) FROM pg_tables WHERE schemaname='public';") != '0':
            host.backup(inside_deployment=True)
        with tempfile.TemporaryDirectory(prefix='release-', dir=ROOT / 'state') as temporary:
            folder = Path(temporary)
            config = folder / 'config.json'
            auth = base64.b64encode((data['actor'] + ':' + data['token']).encode()).decode()
            host.write(config, {'auths': {'ghcr.io': {'auth': auth}}})
            for image in [api, web, migration_image]:
                host.run(['docker', '--config', str(folder), 'pull', image], timeout=420)
                metadata = json.loads(host.run(['docker', 'image', 'inspect', image]))[0]
                if metadata['Config'].get('Labels', {}).get('org.opencontainers.image.revision') != data['sha']:
                    raise ValueError('Image does not attest the verified source commit')
            migration = folder / 'migration.env'
            host.write(migration, 'NODE_ENV=production\nDATABASE_URL=postgresql://siskop_migration:' + host.password('migration') + '@postgres:5432/siskop_staging?connection_limit=1\n')
            image_run(migration_image, ['packages/db-migration/node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema=apps/backend/prisma/schema.prisma'], migration)
            host.runtime_grants()
            seed = folder / 'seed.env'
            values = env_file(ROOT / 'secrets/api.env')
            values.update(env_file(ROOT / 'secrets/seed.env'))
            values['DATABASE_URL'] = env_file(migration)['DATABASE_URL']
            host.write(seed, ''.join(k + '=' + v + '\n' for k, v in values.items()))
            image_run(api, ['apps/backend/dist/hosting/staging-seed.js'], seed,
                [(str(ROOT / 'catalog.json'), '/run/staging-catalog.json')])
        verify_proof(data)
        old_images = before.copy()
        old_compose = (ROOT / 'compose.env').read_text()
        old_runtime = (ROOT / 'secrets/api.env').read_text()
        runtime = env_file(ROOT / 'secrets/api.env')
        runtime['SISKOP_RELEASE_ID'] = data['sha']
        before.update(STAGING_API_IMAGE=api, STAGING_WEB_IMAGE=web)
        host.write(ROOT / 'compose.env', ''.join(k + '=' + v + '\n' for k, v in before.items()))
        host.write(ROOT / 'secrets/api.env', ''.join(k + '=' + v + '\n' for k, v in runtime.items()))
        old_route = (ROOT / 'proxy-upstream.conf').read_text()
        try:
            host.compose('up', '-d', 'api', 'web')
            address = None
            for attempt in range(30):
                try:
                    address = probe(data['sha'])
                    break
                except Exception:
                    time.sleep(1)
            if address is None:
                raise ValueError('Staging candidate did not become ready')
            host.write(ROOT / 'proxy-upstream.conf', f'proxy_pass http://{address}:8081;\n')
            host.run(['nginx', '-t'])
            host.run(['systemctl', 'reload', 'nginx'])
        except Exception:
            host.write(ROOT / 'compose.env', old_compose)
            host.write(ROOT / 'secrets/api.env', old_runtime)
            host.write(ROOT / 'proxy-upstream.conf', old_route)
            if (old_images.get('STAGING_API_IMAGE', '').startswith('ghcr.io/')
                    or re.fullmatch(r'sha256:[a-f0-9]{64}', old_images.get('STAGING_API_IMAGE', ''))):
                host.compose('up', '-d', 'api', 'web')
                old_sha = env_file(ROOT / 'secrets/api.env')['SISKOP_RELEASE_ID']
                for attempt in range(30):
                    try:
                        address = probe(old_sha)
                        host.write(ROOT / 'proxy-upstream.conf', f'proxy_pass http://{address}:8081;\n')
                        host.run(['nginx', '-t'])
                        host.run(['systemctl', 'reload', 'nginx'])
                        break
                    except Exception:
                        time.sleep(1)
                else:
                    raise RuntimeError('Staging rollback needs operator attention')
            raise
        report = {'commit': data['sha'], 'run_id': data['run_id'], 'completed_utc': datetime.now(timezone.utc).isoformat(),
                  'api_digest': data['api_digest'], 'web_digest': data['web_digest'],
                  'migration_digest': data['migration_digest'], 'live_production_changed': False}
        host.write(ROOT / 'state/last-deployed.json', report)
        host.backup(inside_deployment=True)
        return report


def main():
    os.umask(0o077)
    if os.environ.get('SSH_ORIGINAL_COMMAND'):
        raise ValueError('Only the fixed JSON deployment protocol is accepted')
    payload = sys.stdin.buffer.read(16385)
    if len(payload) > 16384:
        raise ValueError('Release request is too large')
    print(json.dumps(deploy(json.loads(payload))))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        raise SystemExit('Staging deployment stopped: ' + type(error).__name__ + ': ' + str(error)) from None
