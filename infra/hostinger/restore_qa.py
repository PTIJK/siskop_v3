"""Operator-only rehearsal: credentials stay on this Mac; no plaintext dump is saved."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
from urllib.parse import quote
from urllib.request import Request, urlopen

from bootstrap_qa import SSH

if sys.flags.optimize:
    raise SystemExit('QA safety checks require Python without -O')

os.umask(0o077)
HERE = Path(__file__).resolve().parent / 'private'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('kind', choices=['source', 'hourly'], help='source: initialize an empty QA database; hourly: restore into a new verification database')
kind = parser.parse_args().kind
state = 'source-success.json' if kind == 'source' else 'last-success.json'
report = json.loads(subprocess.check_output(SSH + ['cat /srv/nexcoop/qa/backup-state/' + state], text=True))
assert report['kind'] == kind and len(report['objects']) == 3
folder = HERE / ('roundtrip-' + kind)
folder.mkdir(mode=0o700, parents=True, exist_ok=True)
assert not folder.is_symlink() and not folder.stat().st_mode & 0o077
token = subprocess.check_output(['gcloud', 'auth', 'print-access-token', '--account=yudith.octo@gmail.com', '--project=siskop-d0f8c'], text=True).strip()
for item in report['objects']:
    assert item['name'].startswith('hostinger/qa/' + kind + '/')
    name = item['name'].rsplit('/', 1)[-1]
    assert name in {'siskop.dump.cms', 'manifest.json.cms', 'checksums.json'}
    assert item['bytes'] <= 128 * 1024 ** 2
    url = 'https://storage.googleapis.com/storage/v1/b/siskop-d0f8c-db-backups/o/' + quote(item['name'], safe='') + '?alt=media&generation=' + item['generation']
    with urlopen(Request(url, headers={'Authorization': 'Bearer ' + token}), timeout=60) as response:
        data = response.read(128 * 1024 ** 2 + 1)
    assert len(data) == item['bytes'] and hashlib.sha256(data).hexdigest() == item['sha256']
    (folder / name).write_bytes(data)
checksums = json.loads((folder / 'checksums.json').read_text())
assert set(checksums) == {'siskop.dump.cms', 'manifest.json.cms'}
for name, sha in checksums.items():
    assert hashlib.sha256((folder / name).read_bytes()).hexdigest() == sha
openssl = '/opt/homebrew/opt/openssl@3/bin/openssl'
def decrypt(name):
    return [openssl, 'cms', '-decrypt', '-binary', '-inform', 'DER', '-in', str(folder / name), '-recip', str(HERE / 'recovery/backup-recipient.pem'), '-inkey', str(HERE / 'recovery/backup-private.pem')]
result = subprocess.run(decrypt('manifest.json.cms'), capture_output=True)
assert result.returncode == 0, 'Manifest authentication failed'
manifest = json.loads(result.stdout)
assert manifest['application'] == 'siskop' and {'Tenant', 'User', '_prisma_migrations'}.issubset(manifest['tables'])
manifest_name = 'offhost-' + kind + '-' + manifest['dump_sha256'][:12] + '.json'
code = '''import sys,json,os,socket
from pathlib import Path
assert socket.gethostname()=='srv2242978'
os.umask(0o077)
payload=json.load(sys.stdin)
import re
assert re.fullmatch(r'offhost-(source|hourly)-[a-f0-9]{12}\.json',payload['name'])
p=Path('/srv/nexcoop/qa/restore-input')/payload['name']
assert not p.exists(), 'Restore manifest already exists'
p.write_text(json.dumps(payload['manifest']))
'''
subprocess.run(SSH + ['python3 -c ' + shlex.quote(code)], input=json.dumps({'name': manifest_name, 'manifest': manifest}), text=True, check=True)
command = '/srv/nexcoop/qa/jobs-venv/bin/python /srv/nexcoop/qa/ops.py restore --manifest /srv/nexcoop/qa/restore-input/' + manifest_name
if kind == 'hourly':
    command += ' --check-only'
plain = subprocess.Popen(decrypt('siskop.dump.cms'), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
try:
    restored = subprocess.run(SSH + [command], stdin=plain.stdout, capture_output=True, timeout=300)
    plain.stdout.close()
    decrypt_status = plain.wait(timeout=10)
    assert restored.returncode == 0, restored.stderr.decode()[-1000:]
    assert decrypt_status == 0, 'Dump authentication failed'
    evidence = json.loads(restored.stdout)
    assert evidence['verified'] and evidence['tables'] == len(manifest['tables'])
    assert evidence['rows'] == sum(item['rows'] for item in manifest['tables'].values())
    evidence['off_host_generation_checksums_verified'] = True
    evidence['recovery_private_key_copied_to_vps'] = False
    evidence['backup_kind'] = kind
    (folder / 'evidence.json').write_text(json.dumps(evidence, indent=2) + '\n')
    print(json.dumps(evidence))
finally:
    if plain.poll() is None:
        plain.kill()
        plain.wait()
