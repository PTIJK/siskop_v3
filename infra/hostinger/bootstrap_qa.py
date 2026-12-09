"""Install a new, private Hostinger QA destination; never replace an existing one."""
import json
from pathlib import Path
import shlex
import subprocess
import sys

if sys.flags.optimize:
    raise SystemExit('QA safety checks require Python without -O')

HERE = Path(__file__).resolve().parent
SSH = ['ssh', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
       '-o', 'UserKnownHostsFile=' + str(HERE / 'ssh_known_hosts'), '-o', 'ConnectTimeout=10',
       '-o', 'ServerAliveInterval=15', '-i', str(Path.home() / '.ssh/id_hostinger_nexcoop'), 'root@100.123.115.78']


def main():
    release = {
        'build_id': '2f281888-04cc-4fba-a89b-b7bc05f466d0',
        'commit': '27135524e5a32ce55117f18705de7e29c5f4927e',
        'api_image_id': 'sha256:56deab1425e59cf4e846711a4b8ab70d4cf77d4a4be14f5c3ca2b827c0c7f900',
        'postgres_image_id': 'sha256:e443cc7244d2e461d857a77890cd9f3f796731f0a5d0b8b8107836bb09fa1013'}
    payload = {name: (HERE / name).read_text() for name in ['compose.qa.yaml', 'ops.py', 'pg_backup.py']}
    payload['requirements.txt'] = (HERE.parent / 'contabo/siskop/requirements.txt').read_text()
    payload['recipient.pem'] = (HERE / 'private/recovery/backup-recipient.pem').read_text()
    payload['release'] = release
    remote = r'''
import json,os,re,secrets,socket,subprocess,sys
from pathlib import Path
root=Path('/srv/nexcoop/qa')
assert os.getuid()==0 and socket.gethostname()=='srv2242978'
assert root.resolve()==root and not root.exists(),'Refusing an existing QA deployment'
payload=json.load(sys.stdin)
assert set(payload)=={'compose.qa.yaml','ops.py','pg_backup.py','requirements.txt','recipient.pem','release'}
release=payload['release']
assert all(re.fullmatch(r'sha256:[a-f0-9]{64}',release[key]) for key in ['api_image_id','postgres_image_id'])
os.umask(0o077)
root.mkdir(parents=True,mode=0o700)
for name in ['secrets','postgres','backup-state','backups','restore-state','restore-input']:
 (root/name).mkdir(mode=0o700)
os.chown(root/'postgres',999,999)
for name in ['compose.qa.yaml','ops.py','pg_backup.py','requirements.txt']:
 (root/name).write_text(payload[name])
(root/'backup-recipient.pem').write_text(payload['recipient.pem'])
(root/'deployment.json').write_text(json.dumps({'application':'siskop','environment':'hostinger-qa','host':'srv2242978'}))
(root/'release.json').write_text(json.dumps(release,indent=2))
(root/'compose.env').write_text('QA_POSTGRES_IMAGE='+release['postgres_image_id']+'\nQA_API_IMAGE='+release['api_image_id']+'\n')
passwords={}
for role in ['bootstrap','runtime','migration','backup']:
 value=secrets.token_urlsafe(36);passwords[role]=value
 path=root/('secrets/'+role+'-password');path.write_text(value)
 if role=='bootstrap': os.chown(path,999,999);path.chmod(0o400)
env={
 'NODE_ENV':'production','PORT':'8080','SISKOP_HOSTING':'contabo','STORAGE_DRIVER':'gcs',
 'STORAGE_BUCKET':'nexcoop-hostinger-qa-disabled','FIREBASE_PROJECT_ID':'nexcoop-hostinger-qa',
 'GOOGLE_CLOUD_PROJECT':'nexcoop-hostinger-qa','FIREBASE_ACCOUNT_PROVISIONING_ENABLED':'false',
 'PUBLIC_APP_URL':'https://qa.nextcoop.tech','CORS_ORIGIN':'https://qa.nextcoop.tech',
 'TENANT_BASE_DOMAIN':'qa.nextcoop.tech','SISKOP_RELEASE_ID':release['build_id'],
 'SCHEDULER_OIDC_AUDIENCE':'https://api.nextcoop.tech/qa-disabled',
 'DATABASE_URL':'postgresql://siskop_runtime:'+passwords['runtime']+'@postgres:5432/siskop_staging?connection_limit=3&pool_timeout=30'
}
for key in ['JWT_SECRET','JWT_REFRESH_SECRET','CENTRAL_GATEWAY_SECRET','TENANT_GATEWAY_SECRET','SCHEDULER_SECRET']:
 env[key]=secrets.token_hex(32)
(root/'secrets/api.env').write_text(''.join(key+'='+value+'\n' for key,value in sorted(env.items())))
for path in (root/'secrets').iterdir():
 if path.name!='bootstrap-password': path.chmod(0o600)
env=os.environ.copy();env.update(DEBIAN_FRONTEND='noninteractive',NEEDRESTART_MODE='l')
with (root/'setup.log').open('a') as log:
 subprocess.run(['apt-get','install','-y','python3-venv'],check=True,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=180)
 subprocess.run(['python3','-m','venv',str(root/'jobs-venv')],check=True,stdout=log,stderr=subprocess.STDOUT,timeout=60)
 subprocess.run([str(root/'jobs-venv/bin/pip'),'install','--disable-pip-version-check','-r',str(root/'requirements.txt')],check=True,stdout=log,stderr=subprocess.STDOUT,timeout=240)
print(json.dumps({'qa_directory_created':True,'runtime_credentials':'new QA-only values','production_credentials_copied':False,'services_started':False}))
'''
    compile(remote, 'hostinger-qa-bootstrap', 'exec')
    result = subprocess.run(SSH + ['python3 -c ' + shlex.quote(remote)], input=json.dumps(payload), text=True, timeout=600)
    raise SystemExit(result.returncode)


if __name__ == '__main__':
    main()
