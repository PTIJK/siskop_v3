"""Send immutable images to the forced-command staging deployment account."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile


def payload():
    if os.environ.get('GITHUB_REF') != 'refs/heads/staging' or os.environ.get('GITHUB_REPOSITORY') != 'PTIJK/siskop_v3':
        raise ValueError('Only the SISKOP staging branch can deploy here')
    data = {'version': 2, 'sha': os.environ['GITHUB_SHA'], 'run_id': os.environ['GITHUB_RUN_ID'],
            'attempt': os.environ['GITHUB_RUN_ATTEMPT'], 'actor': os.environ['GITHUB_ACTOR'],
            'token': os.environ['GH_JOB_TOKEN'], 'api_digest': os.environ['API_DIGEST'], 'web_digest': os.environ['WEB_DIGEST'],
            'migration_digest': os.environ['MIGRATION_DIGEST']}
    if not re.fullmatch('[a-f0-9]{40}', data['sha']) or any(not re.fullmatch('sha256:[a-f0-9]{64}', data[k]) for k in ['api_digest', 'web_digest', 'migration_digest']):
        raise ValueError('Exact commit and immutable image digests required')
    return data


def main():
    os.umask(0o077)
    data = payload()
    with tempfile.TemporaryDirectory(prefix='nexcoop-staging-ssh-') as temporary:
        key = Path(temporary) / 'deploy-key'
        key.write_text(os.environ['STAGING_SSH_KEY'])
        key.chmod(0o600)
        subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
            '-o', 'UserKnownHostsFile=infra/hostinger/staging/contabo_known_hosts', '-o', 'ConnectTimeout=30',
            '-o', 'ServerAliveInterval=15', '-i', str(key), '-p', '2224', 'nexcoop-staging-deploy@100.95.198.30'],
            input=json.dumps(data), text=True, check=True, timeout=1200)


if __name__ == '__main__':
    main()
