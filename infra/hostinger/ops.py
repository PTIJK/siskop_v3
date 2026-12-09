"""Hostinger QA backup and health jobs. Never promote or contact the live database."""
import argparse
import base64
from datetime import datetime, timezone
import fcntl
import hashlib
import hmac
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen

from pg_backup import digest, export, pg_command, query, verify

ROOT = Path('/srv/nexcoop/qa')
PROJECT = 'siskop-d0f8c'
BUCKET = 'siskop-d0f8c-db-backups'
PREFIX = 'hostinger/qa/'
CONTAINER = 'nexcoop-qa-postgres'
IDENTITY = 'nexcoop-hostinger-qa@siskop-d0f8c.iam.gserviceaccount.com'


def private_json(path, value):
    pending = path.with_suffix('.pending')
    pending.write_text(json.dumps(value, indent=2) + '\n')
    pending.chmod(0o600)
    pending.replace(path)


def validate():
    if os.getuid() != 0 or socket.gethostname() != 'srv2242978' or ROOT.resolve() != ROOT:
        raise ValueError('Unexpected QA host or directory')
    marker = json.loads((ROOT / 'deployment.json').read_text())
    if marker != {'application': 'siskop', 'environment': 'hostinger-qa', 'host': 'srv2242978'}:
        raise ValueError('QA deployment marker mismatch')
    info = json.loads(subprocess.check_output(['docker', 'inspect', CONTAINER], text=True))[0]
    labels = info['Config'].get('Labels', {})
    if labels.get('com.docker.compose.project') != 'nexcoop-hostinger-qa' or labels.get('com.nexcoop.environment') != 'hostinger-qa':
        raise ValueError('Unexpected database container')
    if info['HostConfig'].get('PortBindings') or set(info['NetworkSettings']['Networks']) != {'nexcoop-hostinger-qa-database'}:
        raise ValueError('QA database must be private')
    network = json.loads(subprocess.check_output(['docker', 'network', 'inspect', 'nexcoop-hostinger-qa-database'], text=True))[0]
    if network.get('Internal') is not True:
        raise ValueError('QA network must have no external route')
    pins = json.loads((ROOT / 'release.json').read_text())
    if info['Image'] != pins['postgres_image_id']:
        raise ValueError('QA database image differs from its verified pin')
    mounts = {item['Destination']: item['Source'] for item in info['Mounts'] if item['Type'] == 'bind'}
    if mounts != {'/var/lib/postgresql/data': str(ROOT / 'postgres'), '/run/secrets/bootstrap-password': str(ROOT / 'secrets/bootstrap-password')}:
        raise ValueError('Unexpected QA database mounts')
    for path in [ROOT, ROOT / 'secrets', ROOT / 'deployment.json']:
        if path.is_symlink() or path.stat().st_uid != 0 or path.stat().st_mode & 0o077:
            raise ValueError('QA controls must be private and root-owned')


def password(role):
    value = (ROOT / f'secrets/{role}-password').read_text().strip()
    if not re.fullmatch(r'[A-Za-z0-9_-]{40,80}', value):
        raise ValueError('Unexpected database password encoding')
    return value


def sql(value, database='siskop_staging'):
    if database not in {'siskop_staging', 'postgres'} and not re.fullmatch(r'nexcoop_restore_check_[a-f0-9]{12}', database):
        raise ValueError('Unexpected QA database name')
    return query(CONTAINER, database, 'siskop_bootstrap', password('bootstrap'), value)


def initialize_roles():
    if sql("SELECT count(*) FROM pg_roles WHERE rolname IN ('siskop_owner','siskop_runtime','siskop_migration','siskop_backup');") != '0':
        raise ValueError('QA roles already exist')
    commands = ['CREATE ROLE siskop_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;']
    for role in ['runtime', 'migration', 'backup']:
        commands.append(f"CREATE ROLE siskop_{role} LOGIN PASSWORD '{password(role)}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;")
    commands.extend(['ALTER DATABASE siskop_staging OWNER TO siskop_owner;',
        'REVOKE ALL ON DATABASE siskop_staging FROM PUBLIC;',
        'GRANT CONNECT ON DATABASE siskop_staging TO siskop_runtime,siskop_migration,siskop_backup;',
        'GRANT siskop_owner TO siskop_migration;',
        'ALTER ROLE siskop_migration IN DATABASE siskop_staging SET role=siskop_owner;'])
    sql('BEGIN;\n' + '\n'.join(commands) + '\nCOMMIT;')


def restore(manifest_path, check_only):
    with (ROOT / 'restore-state/restore.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return restore_locked(manifest_path, check_only)


def restore_locked(manifest_path, check_only):
    manifest_path = Path(manifest_path).resolve(strict=True)
    if manifest_path.parent != ROOT / 'restore-input':
        raise ValueError('Restore manifest must be in the private input directory')
    manifest = json.loads(manifest_path.read_text())
    sha = manifest.get('dump_sha256', '')
    if not re.fullmatch('[a-f0-9]{64}', sha) or manifest.get('application') != 'siskop':
        raise ValueError('Unexpected restore manifest')
    database = 'nexcoop_restore_check_' + sha[:12] if check_only else 'siskop_staging'
    if check_only:
        if sql(f"SELECT count(*) FROM pg_database WHERE datname='{database}';", 'postgres') != '0':
            raise ValueError('Restore verification database already exists')
    elif (ROOT / 'restore-state/initial.json').exists() or sql("SELECT count(*) FROM pg_tables WHERE schemaname='public';") != '0':
        raise ValueError('Refusing to overwrite a populated QA database')
    with tempfile.TemporaryFile(dir=ROOT / 'restore-input') as archive:
        import sys
        value = hashlib.sha256()
        total = 0
        while chunk := sys.stdin.buffer.read(1024 * 1024):
            total += len(chunk)
            if total > 1024 ** 3:
                raise ValueError('Restore archive exceeds the 1 GiB QA limit')
            value.update(chunk)
            archive.write(chunk)
        if value.hexdigest() != sha:
            raise ValueError('Restore archive checksum mismatch')
        if check_only:
            sql(f'CREATE DATABASE {database} OWNER siskop_owner;', 'postgres')
            sql(f'REVOKE ALL ON DATABASE {database} FROM PUBLIC;', 'postgres')
        sql('DROP SCHEMA public;', database)
        prefix, env = pg_command(CONTAINER, 'siskop_bootstrap', password('bootstrap'))
        archive.seek(0)
        result = subprocess.run(prefix + ['pg_restore', '--no-owner', '--no-acl', '--exit-on-error',
            '--single-transaction', '--role=siskop_owner', '-U', 'siskop_bootstrap', '-d', database],
            stdin=archive, capture_output=True, env=env, timeout=240)
        if result.returncode:
            raise RuntimeError('QA restore failed; data diagnostics withheld')
    report = verify(CONTAINER, database, 'siskop_bootstrap', password('bootstrap'), manifest)
    report.update(database=database, completed_utc=datetime.now(timezone.utc).isoformat(), live_traffic_switched=False)
    if not check_only:
        sql('''REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO siskop_runtime,siskop_backup;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO siskop_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO siskop_runtime;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO siskop_runtime;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO siskop_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO siskop_backup;
REVOKE ALL ON public._prisma_migrations FROM siskop_runtime;''')
    private_json(ROOT / ('restore-state/check-' + sha[:12] + '.json' if check_only else 'restore-state/initial.json'), report)
    return report


def google():
    from google.oauth2 import service_account
    from google.auth.transport.requests import AuthorizedSession
    path = ROOT / 'secrets/google-jobs.json'
    if path.is_symlink() or path.stat().st_uid != 0 or path.stat().st_mode & 0o077:
        raise ValueError('QA jobs identity must be private and root-owned')
    data = json.loads(path.read_text())
    if data.get('client_email') != IDENTITY or data.get('project_id') != PROJECT:
        raise ValueError('Unexpected QA jobs identity')
    credentials = service_account.Credentials.from_service_account_info(data,
        scopes=['https://www.googleapis.com/auth/devstorage.read_write', 'https://www.googleapis.com/auth/monitoring.write'])
    return AuthorizedSession(credentials)


def upload(client, path, name):
    if not name.startswith(PREFIX) or '..' in name or path.is_symlink():
        raise ValueError('Unexpected QA backup object')
    # shortcut: uploads over 128 MiB need resumable streaming before data grows.
    if path.stat().st_size > 128 * 1024 ** 2:
        raise ValueError('Encrypted backup exceeds the reviewed upload budget')
    import google_crc32c
    payload = path.read_bytes()
    checksum = base64.b64encode(google_crc32c.Checksum(payload).digest()).decode()
    metadata = json.dumps({'name': name, 'crc32c': checksum, 'metadata': {'sha256': digest(path)}}).encode()
    boundary = 'nexcoop-' + secrets.token_hex(16)
    body = (f'--{boundary}\r\nContent-Type: application/json\r\n\r\n'.encode() + metadata +
            f'\r\n--{boundary}\r\nContent-Type: application/octet-stream\r\n\r\n'.encode() + payload +
            f'\r\n--{boundary}--\r\n'.encode())
    response = client.post(f'https://storage.googleapis.com/upload/storage/v1/b/{BUCKET}/o',
        params={'uploadType': 'multipart', 'ifGenerationMatch': '0'}, data=body,
        headers={'Content-Type': f'multipart/related; boundary={boundary}'}, timeout=120)
    if response.status_code not in {200, 201}:
        raise RuntimeError('QA off-host upload failed: HTTP ' + str(response.status_code))
    info = response.json()
    if info.get('crc32c') != checksum or int(info['size']) != len(payload):
        raise ValueError('QA off-host checksum mismatch')
    return {'name': name, 'generation': info['generation'], 'bytes': len(payload), 'sha256': digest(path)}


def backup(existing=None):
    with (ROOT / 'backup-state/backup.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + secrets.token_hex(4)
        folder = Path(existing).resolve(strict=True) if existing else ROOT / 'backups' / stamp
        if existing:
            if folder.parent != ROOT / 'backups':
                raise ValueError('Imported encrypted backup is outside the QA backup directory')
        else:
            export(CONTAINER, 'siskop_staging', 'siskop_backup', password('backup'), ROOT / 'backup-recipient.pem', folder)
        checksums = json.loads((folder / 'checksums.json').read_text())
        if set(checksums) != {'siskop.dump.cms', 'manifest.json.cms'}:
            raise ValueError('Unexpected encrypted backup files')
        for name, expected in checksums.items():
            if digest(folder / name) != expected:
                raise ValueError('Local encrypted backup checksum mismatch')
        client = google()
        kind = 'source' if existing else 'hourly'
        objects = [upload(client, folder / name, PREFIX + kind + '/' + stamp + '/' + name)
                   for name in ['siskop.dump.cms', 'manifest.json.cms', 'checksums.json']]
        report = {'completed_utc': datetime.now(timezone.utc).isoformat(), 'kind': kind, 'objects': objects}
        private_json(folder / 'uploaded.json', report)
        private_json(ROOT / ('backup-state/source-success.json' if existing else 'backup-state/last-success.json'), report)
        expire_local_backups()
        return report


def expire_local_backups():
    expected = {'siskop.dump.cms', 'manifest.json.cms', 'checksums.json', 'uploaded.json'}
    for folder in (ROOT / 'backups').iterdir():
        if folder.is_symlink() or not folder.is_dir() or not re.fullmatch(r'\d{8}T\d{6}Z-[a-f0-9]{8}', folder.name):
            continue
        if {item.name for item in folder.iterdir()} != expected or any(item.is_symlink() for item in folder.iterdir()):
            continue
        report = json.loads((folder / 'uploaded.json').read_text())
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(report['completed_utc'])).total_seconds()
        if report.get('kind') == 'hourly' and age > 172800 and len(report.get('objects', [])) == 3:
            if any(not item.get('name', '').startswith(PREFIX + 'hourly/') for item in report['objects']):
                continue
            for name in expected:
                (folder / name).unlink()
            folder.rmdir()


def candidate_health():
    info = json.loads(subprocess.check_output(['docker', 'inspect', 'nexcoop-qa-api'], text=True))[0]
    if (info['Config'].get('Labels', {}).get('com.nexcoop.environment') != 'hostinger-qa'
            or set(info['NetworkSettings']['Networks']) != {'nexcoop-hostinger-qa-database'}):
        raise ValueError('Candidate network isolation changed')
    pins = json.loads((ROOT / 'release.json').read_text())
    if info['Image'] != pins['api_image_id'] or info['HostConfig'].get('PortBindings') or any(item['Type'] == 'bind' for item in info['Mounts']):
        raise ValueError('Candidate image, private ports or credential isolation changed')
    address = ipaddress.ip_address(info['NetworkSettings']['Networks']['nexcoop-hostinger-qa-database']['IPAddress'])
    if address.version != 4 or not address.is_private:
        raise ValueError('Unexpected private candidate address')
    values = dict(item.split('=', 1) for item in info['Config']['Env'] if '=' in item)
    if any(values.get(name) for name in ['RESEND_API_KEY', 'XENDIT_SECRET_KEY', 'GOOGLE_APPLICATION_CREDENTIALS']):
        raise ValueError('Candidate must not carry outbound integration credentials')
    if values.get('SISKOP_RELEASE_ID') != pins['build_id'] or values.get('FIREBASE_PROJECT_ID') != 'nexcoop-hostinger-qa':
        raise ValueError('Candidate release or Firebase isolation changed')
    path = '/api/public/pricing'
    stamp = str(int(time.time() * 1000))
    signature = base64.urlsafe_b64encode(hmac.new(values['CENTRAL_GATEWAY_SECRET'].encode(),
        f'central\n{stamp}\nGET\n{path}'.encode(), hashlib.sha256).digest()).decode().rstrip('=')
    request = Request(f'http://{address}:8080' + path, headers={'User-Agent': 'NexCoop-Hostinger-Monitor/1.0',
        'x-siskop-central-time': stamp, 'x-siskop-central-signature': signature})
    with urlopen(request, timeout=10) as response:
        data = json.load(response)
    if not data.get('success') or not data.get('data', {}).get('packages'):
        raise ValueError('Candidate database readiness failed')
    return True


def health():
    now = datetime.now(timezone.utc)
    healthy = True
    try:
        candidate_health()
        if sql('SELECT 1;') != '1':
            healthy = False
    except Exception:
        healthy = False
    disk = os.statvfs(ROOT)
    free = disk.f_bavail * disk.f_frsize
    mem = dict(line.split(':', 1) for line in Path('/proc/meminfo').read_text().splitlines())
    if free < 10 * 1024 ** 3 or int(mem['MemAvailable'].split()[0]) < 512 * 1024 or os.getloadavg()[1] > 2 * os.cpu_count():
        healthy = False
    result = subprocess.run(['openssl', 'x509', '-in', '/etc/ssl/certs/nexcoop-api.pem', '-checkend', '2592000', '-noout'], capture_output=True)
    if result.returncode:
        healthy = False
    tailnet = json.loads(subprocess.check_output(['tailscale', 'status', '--json'], text=True))
    node = tailnet.get('Self', {})
    if tailnet.get('BackendState') != 'Running' or not node.get('Online'):
        healthy = False
    expiry = datetime.fromisoformat(node['KeyExpiry'].replace('Z', '+00:00')) if node.get('KeyExpiry') else None
    if expiry and (expiry - now).total_seconds() < 2592000:
        healthy = False
    try:
        report = json.loads((ROOT / 'backup-state/last-success.json').read_text())
        age = max(0, int((now - datetime.fromisoformat(report['completed_utc'])).total_seconds()))
    except Exception:
        age = 86400
    values = {'health_ok': int(healthy), 'backup_age_seconds': age, 'disk_free_bytes': free}
    series = [{'metric': {'type': 'custom.googleapis.com/nexcoop_hostinger_qa/' + name},
        'resource': {'type': 'global', 'labels': {'project_id': PROJECT}},
        'points': [{'interval': {'endTime': now.isoformat()}, 'value': {'int64Value': str(value)}}]}
        for name, value in values.items()]
    response = google().post(f'https://monitoring.googleapis.com/v3/projects/{PROJECT}/timeSeries', json={'timeSeries': series}, timeout=30)
    if response.status_code != 200:
        raise RuntimeError('QA metrics upload failed: HTTP ' + str(response.status_code))
    private_json(ROOT / 'backup-state/last-health.json', {'completed_utc': now.isoformat(), **values})
    return values


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['init-roles', 'restore', 'backup', 'health', 'status'])
    parser.add_argument('--manifest')
    parser.add_argument('--check-only', action='store_true')
    parser.add_argument('--encrypted-directory')
    args = parser.parse_args()
    validate()
    if args.operation == 'init-roles':
        initialize_roles()
        report = {'qa_roles_created': True}
    elif args.operation == 'restore':
        report = restore(args.manifest, args.check_only)
    elif args.operation == 'backup':
        report = backup(args.encrypted_directory)
    elif args.operation == 'health':
        report = health()
    else:
        report = {'candidate_ready': candidate_health(), 'live_traffic_switched': False}
    print(json.dumps(report))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        raise SystemExit('Hostinger QA operation failed: ' + type(error).__name__ + ': ' + str(error)) from None
