"""Configure the staging-only GitHub environment and its separate deploy key."""
import base64
import json
import os
from pathlib import Path
from nacl import public, encoding
from github_ops import api, REPO
from bootstrap import PRIVATE


def main():
    os.umask(0o077)
    root = '/repos/' + REPO + '/environments/hostinger-staging'
    environment = api('GET', root, missing=True)
    policy = {'protected_branches': False, 'custom_branch_policies': True}
    if environment is None:
        environment = api('PUT', root, {'deployment_branch_policy': policy})
    elif environment.get('deployment_branch_policy') != policy:
        raise ValueError('An existing staging environment has different protection rules')
    branches = api('GET', root + '/deployment-branch-policies')['branch_policies']
    if any(item.get('name') != 'staging' or item.get('type') != 'branch' for item in branches):
        raise ValueError('The staging environment has unexpected branch access')
    if not branches:
        api('POST', root + '/deployment-branch-policies', {'name': 'staging', 'type': 'branch'})
    oidc = json.loads((Path(__file__).resolve().parent.parent / 'private/ci-oidc.json').read_text())
    for name, value in {'TS_CLIENT_ID': oidc['client_id'], 'TS_AUDIENCE': oidc['audience']}.items():
        existing = api('GET', root + '/variables/' + name, missing=True)
        if existing is None:
            api('POST', root + '/variables', {'name': name, 'value': value})
        elif existing.get('value') != value:
            raise ValueError('Staging identity variable differs: ' + name)
    key = api('GET', root + '/secrets/public-key')
    box = public.SealedBox(public.PublicKey(key['key'].encode(), encoding.Base64Encoder()))
    encrypted = base64.b64encode(box.encrypt((PRIVATE / 'deploy-ed25519').read_bytes())).decode()
    api('PUT', root + '/secrets/HOSTINGER_STAGING_SSH_KEY', {'encrypted_value': encrypted, 'key_id': key['key_id']})
    secret = api('GET', root + '/secrets/HOSTINGER_STAGING_SSH_KEY')
    branches = api('GET', root + '/deployment-branch-policies')['branch_policies']
    if len(branches) != 1 or branches[0]['name'] != 'staging':
        raise ValueError('Unexpected staging deployment branch policy')
    print(json.dumps({'environment': 'hostinger-staging', 'allowed_branch': 'staging', 'secret_installed': secret['name'],
        'production_environment_changed': False, 'admin_ssh_key_shared': False}))


if __name__ == '__main__':
    main()
