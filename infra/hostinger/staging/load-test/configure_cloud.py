"""Provision a temporary branch-restricted environment with synthetic test credentials only."""
import base64
import gzip
import json
import os
from pathlib import Path
import sys
import time
from nacl import public, encoding
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from bootstrap import PRIVATE
from github_ops import api, REPO

ROOT='/repos/'+REPO+'/environments/hostinger-capacity-test'
BRANCH='bugfix/hostinger-capacity'
if sys.argv[1:]==['remove']:
    existing=api('GET',ROOT,missing=True)
    if existing is not None:
        branches=api('GET',ROOT+'/deployment-branch-policies')['branch_policies']
        assert len(branches)==1 and branches[0]['name']==BRANCH and branches[0]['type']=='branch'
        api('DELETE',ROOT)
    print('Temporary load-test environment and synthetic secrets deleted')
    raise SystemExit(0)
assert sys.argv[1:]==[]
os.umask(0o077)
deadline=(PRIVATE/'load-test-session.json').stat().st_mtime+3150
assert deadline-time.time()>30*60, 'Renew the mail guard before provisioning the runner'
payloads=[]
for n in range(1,14):
    suffix=f'-{n:02d}'
    setup=json.loads((PRIVATE/f'load-test-session{suffix}.json').read_text())
    f=setup['fixture']
    assert setup['mail_blocked'] and f['slug']==f'loadtest13{suffix}' and len(f['users'])==10
    assert all(u['email'].endswith('@example.test') for u in f['users'])
    setup.pop('edgeSecret',None);f.pop('password',None)
    members=json.loads((PRIVATE/f'load-test-members-fixture{suffix}.json').read_text())
    assert len(members['members'])==500 and all(m['nik'].startswith('99') for m in members['members'])
    selected=[members['members'][i*17%500] for i in range(50)]
    members['registeredMembers']=500;members['members']=selected
    staff=json.loads((PRIVATE/f'load-test-auth{suffix}.json').read_text())
    for auth in staff:
        claims=json.loads(base64.urlsafe_b64decode(auth['accessToken'].split('.')[1]+'=='))
        assert claims['tenantId']==f['tenantId'] and claims['role'] in ['tenant_admin','accountant']
    auth_file=PRIVATE/f'load-test-members-auth{suffix}.json'
    member_auth=json.loads(auth_file.read_text()) if auth_file.exists() else {}
    member_auth={m['id']:member_auth[m['id']] for m in selected if m['id'] in member_auth}
    data={'setup':setup,'members':members,'staff':staff,'memberAuth':member_auth,'deadline':deadline}
    value=base64.b64encode(gzip.compress(json.dumps(data).encode())).decode()
    assert len(value)<48000, 'Synthetic fixture exceeds one environment secret'
    payloads.append(value)
assert api('GET',ROOT,missing=True) is None, 'Do not overwrite an existing environment'
api('PUT',ROOT,{'deployment_branch_policy':{'protected_branches':False,'custom_branch_policies':True}})
api('POST',ROOT+'/deployment-branch-policies',{'name':BRANCH,'type':'branch'})
key=api('GET',ROOT+'/secrets/public-key')
box=public.SealedBox(public.PublicKey(key['key'].encode(),encoding.Base64Encoder()))
for n,value in enumerate(payloads,1):
    encrypted=base64.b64encode(box.encrypt(value.encode())).decode()
    api('PUT',ROOT+f'/secrets/NEXCOOP_LOAD_TEST_{n:02d}',{'encrypted_value':encrypted,'key_id':key['key_id']})
print(json.dumps({'environment':'hostinger-capacity-test','branch':BRANCH,'synthetic_cooperatives':13,
                  'max_encrypted_fixture_plaintext_bytes':max(map(len,payloads)),'infra_credentials_shared':False}))
