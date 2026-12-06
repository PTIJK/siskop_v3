"""Operator GitHub API access for this repository; credentials never enter command arguments."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

REPO = 'PTIJK/siskop_v3'


def api(method, path, data=None, missing=False):
    if path != '/repos/' + REPO and not path.startswith('/repos/' + REPO + '/'):
        raise ValueError('GitHub access is restricted to this repository')
    credential = subprocess.run(['git', 'credential', 'fill'], input='protocol=https\nhost=github.com\n\n', text=True, capture_output=True, check=True, timeout=30)
    values = dict(line.split('=', 1) for line in credential.stdout.splitlines() if '=' in line)
    token = values.get('password', '')
    if not re.fullmatch('[A-Za-z0-9_.-]{20,2048}', token):
        raise ValueError('No usable GitHub credential available')
    config = '\n'.join(['url = ' + json.dumps('https://api.github.com' + path),
        'request = ' + json.dumps(method), 'header = "Authorization: Bearer ' + token + '"',
        'header = "Accept: application/vnd.github+json"', 'header = "X-GitHub-Api-Version: 2026-03-10"',
        'header = "Content-Type: application/json"', 'user-agent = "NexCoop-Staging-Setup/1.0"',
        'max-time = 30', 'silent', 'show-error']) + '\n'
    with tempfile.TemporaryDirectory(prefix='nexcoop-github-') as temporary:
        args = ['curl', '--config', '-', '--write-out', '\n%{http_code}']
        if data is not None:
            payload = Path(temporary) / 'body.json'
            payload.write_text(json.dumps(data)); payload.chmod(0o600)
            args += ['--data-binary', '@' + str(payload)]
        result = subprocess.run(args, input=config, text=True, capture_output=True, timeout=40)
    if result.returncode:
        raise RuntimeError('GitHub connection failed: curl ' + str(result.returncode))
    body, status = result.stdout.rsplit('\n', 1)
    if missing and status == '404':
        return None
    if not status.startswith('2'):
        raise RuntimeError('GitHub ' + method + ' operation failed: HTTP ' + status)
    return json.loads(body) if body.strip() else {}
