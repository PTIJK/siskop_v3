"""Create-only encrypted backup storage for Hostinger staging; never mounted into the API."""
import base64
import json
from pathlib import Path
import secrets
from pg_backup import digest
ROOT = Path('/srv/nexcoop/staging')
PROJECT = 'siskop-d0f8c'
BUCKET = 'siskop-d0f8c-db-backups'
PREFIX = 'hostinger/staging/'
IDENTITY = 'nexcoop-hostinger-staging@siskop-d0f8c.iam.gserviceaccount.com'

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
