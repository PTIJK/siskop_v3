"""Encrypt Hostinger production backups and send them to the private write-only prefix."""
import argparse
from datetime import datetime, timezone
import fcntl
import json
from pathlib import Path
from secrets import token_hex
import subprocess
import sys

from pg_backup import digest, export
from restore import ROOT, DATABASE, CONTAINER, guard

sys.path.append('/srv/nexcoop/qa')
import ops as transport
from google.auth.transport.requests import AuthorizedSession
from google.oauth2.service_account import Credentials


PREFIX = 'hostinger/production/'
transport.PREFIX = PREFIX


def client():
    path = ROOT / 'secrets/google-backup.json'
    if path.resolve() != path or path.stat().st_uid != 0 or path.stat().st_mode & 0o077:
        raise ValueError('Backup credential is not private')
    info = json.loads(path.read_text())
    if info['project_id'] != 'siskop-d0f8c' or info['client_email'] != 'nexkop-hostinger-backup@siskop-d0f8c.iam.gserviceaccount.com':
        raise ValueError('Unexpected backup identity')
    return AuthorizedSession(Credentials.from_service_account_info(info,
        scopes=['https://www.googleapis.com/auth/devstorage.read_write']))


def encrypt(source, destination):
    subprocess.run(['openssl', 'cms', '-encrypt', '-aes-256-gcm', '-binary', '-outform', 'DER',
        '-in', str(source), '-out', str(destination), str(ROOT / 'backup-recipient.pem')],
        check=True, capture_output=True, timeout=120)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--probe', action='store_true')
    args = parser.parse_args()
    guard(require_app_stopped=False)
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + token_hex(4)
    backups = ROOT / 'backups'
    with (backups / '.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        folder = backups / stamp
        if args.probe:
            folder.mkdir(mode=0o700)
            sample = folder / 'probe.txt'
            sample.write_text('NexKop production backup transport probe; no application data.\n')
            encrypt(sample, folder / 'probe.txt.cms')
            sample.unlink()
            files, kind = ['probe.txt.cms'], 'probes'
        else:
            export(CONTAINER, DATABASE, 'siskop_backup', (ROOT / 'secrets/postgres-backup').read_text().strip(),
                   ROOT / 'backup-recipient.pem', folder)
            # Capture files after the database snapshot so new uploads can only add extra objects.
            tree = ROOT / 'uploads'
            if any(item.is_symlink() for item in tree.rglob('*')):
                raise ValueError('Unexpected symlink in uploads')
            archive = folder / 'uploads.tar'
            try:
                subprocess.run(['tar', '-C', str(tree), '-cf', str(archive), '.'], check=True, capture_output=True, timeout=120)
                encrypt(archive, folder / 'uploads.tar.cms')
            finally:
                archive.unlink(missing_ok=True)
            files = ['siskop.dump.cms', 'manifest.json.cms', 'uploads.tar.cms']
            (folder / 'checksums.json').write_text(json.dumps({name: digest(folder / name) for name in files}) + '\n')
            files.append('checksums.json')
            kind = 'hourly'
        with client() as session:
            objects = [transport.upload(session, folder / name, PREFIX + kind + '/' + stamp + '/' + name) for name in files]
        report = {'kind': kind, 'objects': objects}
        transport.private_json(folder / 'uploaded.json', report)
        if not args.probe:
            transport.private_json(backups / 'last-success.json', report)
        print(json.dumps(report))


if __name__ == '__main__':
    import os
    os.umask(0o077)
    try:
        main()
    except Exception as error:
        raise SystemExit(f'Production backup stopped: {error}') from None
