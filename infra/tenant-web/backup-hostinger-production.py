"""Encrypt Hostinger production backups and send them to a private Cloudflare R2 bucket."""
import argparse
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import re
from secrets import token_hex
import subprocess

from pg_backup import digest, export
from restore import ROOT, DATABASE, CONTAINER, guard

PREFIX = 'hostinger/production/'


def backup_target():
    path = ROOT / 'secrets/r2-backup.json'
    if path.resolve() != path or path.stat().st_uid != 0 or path.stat().st_mode & 0o077:
        raise ValueError('Backup credential is not private')
    config = json.loads(path.read_text())
    if not re.fullmatch(r'https://[a-f0-9]{32}\.r2\.cloudflarestorage\.com', config['endpoint']):
        raise ValueError('Invalid R2 backup endpoint')
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{1,61}[a-z0-9]', config['bucket']):
        raise ValueError('Invalid R2 backup bucket')
    if not config['access_key_id'] or not config['secret_access_key']:
        raise ValueError('Backup credentials are incomplete')
    return config


def upload(config, source, key):
    sha256 = digest(source)
    env = {
        'PATH': '/usr/local/bin:/usr/bin:/bin',
        'AWS_ACCESS_KEY_ID': config['access_key_id'],
        'AWS_SECRET_ACCESS_KEY': config['secret_access_key'],
        'AWS_DEFAULT_REGION': 'auto',
        'AWS_CONFIG_FILE': '/dev/null',
        'AWS_SHARED_CREDENTIALS_FILE': '/dev/null',
        'AWS_EC2_METADATA_DISABLED': 'true',
        'AWS_PAGER': '',
        'AWS_REQUEST_CHECKSUM_CALCULATION': 'when_required',
        'AWS_RESPONSE_CHECKSUM_VALIDATION': 'when_required',
    }
    command = ['aws', '--endpoint-url', config['endpoint'], '--no-cli-pager']
    bucket = config['bucket']
    subprocess.run([*command, 's3', 'cp', str(source), f's3://{bucket}/{key}',
        '--metadata', f'sha256={sha256}', '--only-show-errors'],
        env=env, check=True, capture_output=True, timeout=1200)
    remote = subprocess.run([*command, 's3api', 'head-object', '--bucket', bucket, '--key', key],
        env=env, check=True, capture_output=True, timeout=30)
    info = json.loads(remote.stdout)
    if info.get('ContentLength') != source.stat().st_size or info.get('Metadata', {}).get('sha256') != sha256:
        raise ValueError('Uploaded backup metadata does not match the local archive')
    return {'key': key, 'size': source.stat().st_size, 'sha256': sha256}


def private_json(path, value):
    pending = path.with_suffix('.tmp')
    pending.write_text(json.dumps(value) + '\n')
    pending.replace(path)


def encrypt(source, destination):
    subprocess.run(['openssl', 'cms', '-encrypt', '-aes-256-gcm', '-binary', '-outform', 'DER',
        '-in', str(source), '-out', str(destination), str(ROOT / 'backup-recipient.pem')],
        check=True, capture_output=True, timeout=120)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--probe', action='store_true')
    modes.add_argument('--rehearsal', action='store_true')
    args = parser.parse_args()
    guard(require_app_stopped=False)
    config = backup_target()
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
            kind = 'rehearsal' if args.rehearsal else 'hourly'
        objects = [upload(config, folder / name, f"{PREFIX}{kind}/{stamp}/{name}") for name in files]
        report = {'provider': 'r2', 'bucket': config['bucket'], 'kind': kind, 'objects': objects}
        private_json(folder / 'uploaded.json', report)
        if kind == 'hourly':
            private_json(backups / 'last-success.json', report)
        print(json.dumps(report))


if __name__ == '__main__':
    os.umask(0o077)
    try:
        main()
    except Exception as error:
        raise SystemExit(f'Production backup stopped: {type(error).__name__}') from None
