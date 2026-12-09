"""Restore a verified SISKOP archive into the empty Hostinger destination."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile

from pg_backup import pg_command, query, verify


ROOT = Path('/srv/nexcoop/production')
DATABASE = 'nexkop_production'
CONTAINER = 'nexkop-hostinger-production-postgres-1'
BOOTSTRAP = 'siskop_bootstrap'


def guard(require_app_stopped=True):
    if os.getuid() != 0 or socket.gethostname() != 'srv2242978' or ROOT.resolve() != ROOT:
        raise ValueError('Unexpected restore host')
    if ROOT.stat().st_uid != 0 or ROOT.stat().st_mode & 0o077:
        raise ValueError('Production restore directory is not private')
    item = json.loads(subprocess.check_output(['docker', 'inspect', CONTAINER], text=True))[0]
    mounts = {m['Destination']: m['Source'] for m in item['Mounts']}
    expected = {'/var/lib/postgresql/data': str(ROOT / 'postgres'),
                '/run/secrets/postgres-bootstrap': str(ROOT / 'secrets/postgres-bootstrap')}
    if mounts != expected or item['HostConfig']['PortBindings'] or not item['State']['Running']:
        raise ValueError('Unexpected destination Postgres container')
    if require_app_stopped and any(name.startswith('nexkop-hostinger-production-app') for name in subprocess.check_output(
            ['docker', 'ps', '--format', '{{.Names}}'], text=True).splitlines()):
        raise ValueError('Stop the destination app before restoring the database')


def apply(manifest, password):
    sha = manifest.get('dump_sha256', '')
    tables = manifest.get('tables', {})
    if (manifest.get('application') != 'siskop' or manifest.get('database') != 'siskop_staging'
            or not re.fullmatch(r'[0-9a-f]{64}', sha) or not {'Tenant', 'User', '_prisma_migrations'}.issubset(tables)):
        raise ValueError('Invalid SISKOP snapshot manifest')
    if query(CONTAINER, DATABASE, BOOTSTRAP, password,
             "SELECT count(*) FROM pg_tables WHERE schemaname='public';") != '0':
        raise ValueError('Restore destination is not empty')
    prefix, env = pg_command(CONTAINER, BOOTSTRAP, password)
    with tempfile.TemporaryFile(dir=ROOT / 'incoming') as archive:
        checksum = hashlib.sha256()
        size = 0
        while chunk := sys.stdin.buffer.read(1024 * 1024):
            size += len(chunk)
            if size > 1024 ** 3:
                raise ValueError('Snapshot exceeds the restore limit')
            checksum.update(chunk)
            archive.write(chunk)
        if checksum.hexdigest() != sha:
            raise ValueError('Snapshot checksum mismatch')
        query(CONTAINER, DATABASE, BOOTSTRAP, password, 'DROP SCHEMA IF EXISTS public;')
        archive.seek(0)
        result = subprocess.run(prefix + ['pg_restore', '--no-owner', '--no-acl', '--exit-on-error',
            '--single-transaction', '--role=siskop_owner', '-U', BOOTSTRAP, '-d', DATABASE],
            stdin=archive, capture_output=True, env=env, timeout=240)
        if result.returncode:
            raise RuntimeError('Restore failed; private diagnostics required')
    report = verify(CONTAINER, DATABASE, BOOTSTRAP, password, manifest)
    query(CONTAINER, DATABASE, BOOTSTRAP, password, '''
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO siskop_runtime,siskop_backup;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO siskop_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO siskop_runtime;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO siskop_runtime;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO siskop_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO siskop_backup;
REVOKE ALL ON public._prisma_migrations FROM siskop_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE siskop_owner IN SCHEMA public
  GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO siskop_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE siskop_owner IN SCHEMA public GRANT SELECT ON TABLES TO siskop_backup;
''')
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--manifest', type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    guard()
    password = (ROOT / 'secrets/postgres-bootstrap').read_text().strip()
    if args.check:
        tables = query(CONTAINER, DATABASE, BOOTSTRAP, password,
            "SELECT count(*) FROM pg_tables WHERE schemaname='public';")
        print(json.dumps({'database': DATABASE, 'ready_for_restore': tables == '0'}))
        return 0 if tables == '0' else 1
    incoming = ROOT / 'incoming'
    if args.manifest is None or args.manifest.resolve(strict=True).parent != incoming:
        raise ValueError('Use a manifest in the private incoming directory')
    with (incoming / 'restore.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        report = apply(json.loads(args.manifest.read_text()), password)
        (incoming / 'restore-verified.json').write_text(json.dumps(report) + '\n')
        print(json.dumps(report))
    return 0


if __name__ == '__main__':
    if sys.flags.optimize:
        raise SystemExit('Run without -O')
    try:
        raise SystemExit(main())
    except Exception as error:
        raise SystemExit(f'Restore stopped: {error}') from None
