"""Fixed-scope Hostinger staging operations; never the QA restore or live databases."""
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
from datetime import datetime, timezone
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from pg_backup import query, export, digest

ROOT = Path('/srv/nexcoop/staging')
CONTAINER = 'nexcoop-staging-postgres'
NETWORK = 'nexcoop-hostinger-staging-database'
PROJECT = 'nexcoop-hostinger-staging'
PG_IMAGE = 'sha256:e443cc7244d2e461d857a77890cd9f3f796731f0a5d0b8b8107836bb09fa1013'


def run(args, **kwargs):
    result = subprocess.run(args, capture_output=True, **kwargs)
    if result.returncode:
        raise RuntimeError(Path(args[0]).name + ' operation failed; inspect private staging diagnostics')
    return result.stdout


def write(path, value):
    pending = path.with_suffix(path.suffix + '.pending')
    pending.write_text(value if isinstance(value, str) else json.dumps(value, indent=2) + '\n')
    pending.chmod(0o600)
    pending.replace(path)


def validate():
    if os.getuid() != 0 or socket.gethostname() != 'srv2242978' or ROOT.resolve() != ROOT:
        raise ValueError('Unexpected staging host or directory')
    marker = json.loads((ROOT / 'deployment.json').read_text())
    if marker != {'application': 'siskop', 'environment': 'hostinger-staging', 'host': 'srv2242978'}:
        raise ValueError('Unexpected staging deployment marker')
    for p in [ROOT, ROOT / 'deployment.json', ROOT / 'secrets', ROOT / 'compose.yaml', ROOT / 'host.py', ROOT / 'deploy.py']:
        if p.is_symlink() or p.stat().st_uid != 0 or p.stat().st_mode & 0o077:
            raise ValueError('Staging controls must be private and root-owned')
    info = json.loads(run(['docker', 'inspect', CONTAINER]))[0]
    if info['Config'].get('Labels', {}).get('com.docker.compose.project') != PROJECT or info['Image'] != PG_IMAGE:
        raise ValueError('Unexpected staging PostgreSQL container')
    if info['HostConfig'].get('PortBindings') or set(info['NetworkSettings']['Networks']) != {NETWORK}:
        raise ValueError('Staging database must remain private')
    mounts = {m['Destination']: m['Source'] for m in info['Mounts'] if m['Type'] == 'bind'}
    if mounts != {'/var/lib/postgresql/data': str(ROOT / 'postgres'), '/run/secrets/bootstrap-password': str(ROOT / 'secrets/bootstrap-password')}:
        raise ValueError('Unexpected staging database mounts')
    if not json.loads(run(['docker', 'network', 'inspect', NETWORK]))[0].get('Internal'):
        raise ValueError('Staging network must block external traffic')


def password(role):
    value = (ROOT / ('secrets/' + role + '-password')).read_text().strip()
    if not re.fullmatch('[A-Za-z0-9_-]{40,80}', value):
        raise ValueError('Unexpected database credential encoding')
    return value


def sql(value):
    return query(CONTAINER, 'siskop_staging', 'siskop_bootstrap', password('bootstrap'), value)


def compose(*args):
    return run(['docker', 'compose', '--env-file', str(ROOT / 'compose.env'), '-f', str(ROOT / 'compose.yaml'), '--profile', 'application', *args], timeout=180)


def runtime_grants():
    sql((ROOT / 'runtime-grants.sql').read_text())


def initialize_roles():
    if sql("SELECT count(*) FROM pg_roles WHERE rolname IN ('siskop_owner','siskop_runtime','siskop_migration','siskop_backup');") != '0':
        raise ValueError('Staging roles already exist')
    statements = ['CREATE ROLE siskop_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;']
    for role in ['runtime', 'migration', 'backup']:
        statements.append(f"CREATE ROLE siskop_{role} LOGIN PASSWORD '{password(role)}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;")
    statements.extend(['ALTER DATABASE siskop_staging OWNER TO siskop_owner;',
        'REVOKE ALL ON DATABASE siskop_staging FROM PUBLIC;',
        'GRANT CONNECT ON DATABASE siskop_staging TO siskop_runtime,siskop_migration,siskop_backup;',
        'GRANT siskop_owner TO siskop_migration;',
        'ALTER ROLE siskop_migration IN DATABASE siskop_staging SET role=siskop_owner;'])
    sql('BEGIN;\n' + '\n'.join(statements) + '\nCOMMIT;')


def backup(inside_deployment=False):
    with (ROOT / 'state/deploy.lock').open('a') as operation:
        if not inside_deployment:
            fcntl.flock(operation, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return snapshot_backup()


def snapshot_backup():
    from storage import google, upload
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + secrets.token_hex(4)
    folder = ROOT / 'backups' / stamp
    paused = False
    api = subprocess.run(['docker', 'inspect', 'nexcoop-staging-api'], capture_output=True)
    if api.returncode == 0:
        info = json.loads(api.stdout)[0]
        if info['Config'].get('Labels', {}).get('com.docker.compose.project') != PROJECT:
            raise ValueError('Unexpected staging API during snapshot')
        if info['State'].get('Running') and not info['State'].get('Paused'):
            run(['docker', 'pause', 'nexcoop-staging-api'])
            paused = True
    try:
        exported = export(CONTAINER, 'siskop_staging', 'siskop_backup', password('backup'), ROOT / 'backup-recipient.pem', folder)
        with tempfile.TemporaryDirectory(prefix='plain-files-', dir=folder) as temporary:
            archive = Path(temporary) / 'uploads.tar'
            run(['tar', '--create', '--file', str(archive), '--directory', str(ROOT / 'uploads'), '.'], timeout=120)
            files_sha = digest(archive)
            run(['openssl', 'cms', '-encrypt', '-aes-256-gcm', '-binary', '-outform', 'DER', '-in', str(archive),
                 '-out', str(folder / 'uploads.tar.cms'), str(ROOT / 'backup-recipient.pem')], timeout=120)
    finally:
        if paused:
            run(['docker', 'unpause', 'nexcoop-staging-api'])
    checksums = json.loads((folder / 'checksums.json').read_text())
    checksums['uploads.tar.cms'] = digest(folder / 'uploads.tar.cms')
    write(folder / 'checksums.json', checksums)
    client = google()
    objects = [upload(client, folder / name, 'hostinger/staging/hourly/' + stamp + '/' + name)
               for name in ['siskop.dump.cms', 'manifest.json.cms', 'uploads.tar.cms', 'checksums.json']]
    report = {'completed_utc': datetime.now(timezone.utc).isoformat(), 'objects': objects,
              'uploads_tar_sha256': files_sha, **exported}
    write(folder / 'uploaded.json', report)
    write(ROOT / 'state/last-backup.json', report)
    for old in (ROOT / 'backups').iterdir():
        if old.is_symlink() or not re.fullmatch(r'\d{8}T\d{6}Z-[a-f0-9]{8}', old.name):
            continue
        expected = {'siskop.dump.cms', 'manifest.json.cms', 'uploads.tar.cms', 'checksums.json', 'uploaded.json'}
        if {p.name for p in old.iterdir()} != expected or any(p.is_symlink() for p in old.iterdir()):
            continue
        previous = json.loads((old / 'uploaded.json').read_text())
        if (datetime.now(timezone.utc) - datetime.fromisoformat(previous['completed_utc'])).total_seconds() > 172800:
            for name in expected:
                (old / name).unlink()
            old.rmdir()
    return report


if __name__ == '__main__':
    os.umask(0o077)
    validate()
    if sys.argv[1:] == ['init-roles']:
        initialize_roles()
    elif sys.argv[1:] == ['backup']:
        print(json.dumps(backup()))
    else:
        raise SystemExit('Only init-roles or backup operations are accepted')
