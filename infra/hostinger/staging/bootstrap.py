"""Create a fresh staging destination and a forced-command CI account; never overwrite it."""
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys

HERE = Path(__file__).resolve().parent
PRIVATE = Path('/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/private/staging')
SSH = ['ssh', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
       '-o', 'UserKnownHostsFile=' + str(HERE.parent / 'ssh_known_hosts'), '-o', 'ConnectTimeout=10',
       '-o', 'ServerAliveInterval=15', '-i', str(Path.home() / '.ssh/id_hostinger_nexcoop'), 'root@100.123.115.78']


def main():
    if sys.flags.optimize:
        raise SystemExit('Safety checks require Python without -O')
    os.umask(0o077)
    PRIVATE.mkdir(mode=0o700, parents=True, exist_ok=True)
    key = PRIVATE / 'deploy-ed25519'
    if not key.exists():
        subprocess.run(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-C', 'nexcoop-staging-ci', '-f', str(key)], check=True)
    names = ['compose.yaml', 'host.py', 'deploy.py', 'storage.py', 'health.py', 'daily.py', 'runtime-grants.sql',
             'nexcoop-staging-backup.service', 'nexcoop-staging-backup.timer', 'nexcoop-staging-health.service', 'nexcoop-staging-health.timer', 'nexcoop-staging-daily.service', 'nexcoop-staging-daily.timer']
    data = {'files': {name: (HERE / name).read_text() for name in names},
            'pg_backup.py': (HERE.parent / 'pg_backup.py').read_text(),
            'catalog.json': (HERE.parents[2] / 'docs/package-modules/pricing.seed.json').read_text(),
            'recipient': Path('/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/private/recovery/backup-recipient.pem').read_text(),
            'ssh_public_key': key.with_suffix('.pub').read_text().strip()}
    remote = r'''
import json,os,re,secrets,socket,subprocess,sys,time
from pathlib import Path
if sys.flags.optimize:raise SystemExit('Safety checks require Python without -O')
root=Path('/srv/nexcoop/staging')
assert os.getuid()==0 and socket.gethostname()=='srv2242978' and root.resolve()==root and not root.exists()
payload=json.load(sys.stdin)
assert set(payload)=={'files','pg_backup.py','catalog.json','recipient','ssh_public_key'}
assert re.fullmatch(r'ssh-ed25519 [A-Za-z0-9+/=]+ nexcoop-staging-ci',payload['ssh_public_key'])
assert subprocess.run(['id','nexcoop-staging-deploy'],capture_output=True).returncode!=0
os.umask(0o077)
root.mkdir(parents=True,mode=0o700)
for name in ['secrets','postgres','uploads','backups','state']:(root/name).mkdir(mode=0o700)
os.chown(root/'postgres',999,999);os.chown(root/'uploads',1000,1000)
expected={'compose.yaml','host.py','deploy.py','storage.py','health.py','daily.py','runtime-grants.sql','nexcoop-staging-backup.service','nexcoop-staging-backup.timer','nexcoop-staging-health.service','nexcoop-staging-health.timer','nexcoop-staging-daily.service','nexcoop-staging-daily.timer'}
assert set(payload['files'])==expected
for name,value in payload['files'].items():
 if name.endswith(('.service','.timer')):
  destination=Path('/etc/systemd/system')/name;assert not destination.exists();destination.write_text(value);destination.chmod(0o644)
 else:(root/name).write_text(value)
(root/'pg_backup.py').write_text(payload['pg_backup.py'])
(root/'catalog.json').write_text(payload['catalog.json']);(root/'catalog.json').chmod(0o644)
(root/'backup-recipient.pem').write_text(payload['recipient'])
(root/'deployment.json').write_text(json.dumps({'application':'siskop','environment':'hostinger-staging','host':'srv2242978'}))
pg='sha256:e443cc7244d2e461d857a77890cd9f3f796731f0a5d0b8b8107836bb09fa1013'
(root/'compose.env').write_text('STAGING_POSTGRES_IMAGE='+pg+'\nSTAGING_API_IMAGE=nexcoop-staging-api-unconfigured:invalid\nSTAGING_WEB_IMAGE=nexcoop-staging-web-unconfigured:invalid\n')
(root/'proxy-upstream.conf').write_text('return 503;\n')
passwords={}
for role in ['bootstrap','runtime','migration','backup']:
 passwords[role]=secrets.token_urlsafe(36)
 p=root/('secrets/'+role+'-password');p.write_text(passwords[role]);p.chmod(0o600)
 if role=='bootstrap':os.chown(p,999,999);p.chmod(0o400)
env={'NODE_ENV':'production','PORT':'8080','HOME':'/tmp','SISKOP_HOSTING':'hostinger-staging','STORAGE_DRIVER':'local','STORAGE_PATH':'/srv/uploads',
 'IDENTITY_PROVIDER':'staging-local','FIREBASE_ACCOUNT_PROVISIONING_ENABLED':'false','PUBLIC_APP_URL':'https://nextcoop.tech',
 'CORS_ORIGIN':'https://nextcoop.tech','TENANT_BASE_DOMAIN':'nextcoop.tech','TENANT_DOMAINS_ENABLED':'true',
 'TENANT_LOGIN_SELECTION_ENABLED':'true','SISKOP_RELEASE_ID':'unconfigured','FINANCIAL_APPROVAL_REQUIRED':'true',
 'DATABASE_URL':'postgresql://siskop_runtime:'+passwords['runtime']+'@postgres:5432/siskop_staging?connection_limit=3&pool_timeout=30'}
for k in ['JWT_SECRET','JWT_REFRESH_SECRET','CENTRAL_GATEWAY_SECRET','TENANT_GATEWAY_SECRET','SCHEDULER_SECRET','STAGING_IDENTITY_SECRET']:env[k]=secrets.token_hex(32)
(root/'secrets/api.env').write_text(''.join(k+'='+v+'\n' for k,v in env.items()))
(root/'secrets/web.env').write_text(''.join(k+'='+env[k]+'\n' for k in ['CENTRAL_GATEWAY_SECRET','TENANT_GATEWAY_SECRET']))
operator=secrets.token_urlsafe(27);demo=secrets.token_urlsafe(27)
(root/'secrets/seed.env').write_text('STAGING_OPERATOR_PASSWORD='+operator+'\nSTAGING_DEMO_PASSWORD='+demo+'\n')
subprocess.run(['docker','compose','--env-file',str(root/'compose.env'),'-f',str(root/'compose.yaml'),'up','-d','postgres'],check=True,capture_output=True)
for n in range(45):
 info=json.loads(subprocess.check_output(['docker','inspect','nexcoop-staging-postgres'],text=True))[0]
 if info.get('State',{}).get('Health',{}).get('Status')=='healthy':break
 time.sleep(1)
else:raise RuntimeError('Staging PostgreSQL not healthy')
subprocess.run(['/srv/nexcoop/qa/jobs-venv/bin/python',str(root/'host.py'),'init-roles'],check=True,capture_output=True)
launcher=Path('/usr/local/sbin/nexcoop-staging-deploy');assert not launcher.exists()
launcher.write_text('#!/bin/sh\nset -eu\nexec /srv/nexcoop/qa/jobs-venv/bin/python /srv/nexcoop/staging/deploy.py\n');launcher.chmod(0o755)
subprocess.run(['useradd','--create-home','--shell','/bin/sh','nexcoop-staging-deploy'],check=True,capture_output=True)
import pwd
user=pwd.getpwnam('nexcoop-staging-deploy');home=Path(user.pw_dir);home.chmod(0o700)
ssh=home/'.ssh';ssh.mkdir(mode=0o700);authorized=ssh/'authorized_keys'
authorized.write_text('restrict,command="sudo -n /usr/local/sbin/nexcoop-staging-deploy" '+payload['ssh_public_key']+'\n');authorized.chmod(0o600)
for p in [home,ssh,authorized]:os.chown(p,user.pw_uid,user.pw_gid)
sudo=Path('/etc/sudoers.d/nexcoop-staging-deploy');assert not sudo.exists()
sudo.write_text('nexcoop-staging-deploy ALL=(root) NOPASSWD: /usr/local/sbin/nexcoop-staging-deploy ""\n');sudo.chmod(0o440)
subprocess.run(['visudo','-cf',str(sudo)],check=True,capture_output=True)
key=Path('/etc/ssl/private/nexcoop-staging.key');csr=Path('/etc/ssl/certs/nexcoop-staging.csr')
assert not key.exists() and not csr.exists()
subprocess.run(['openssl','req','-new','-newkey','rsa:3072','-nodes','-keyout',str(key),'-out',str(csr),'-subj','/CN=nextcoop.tech','-addext','subjectAltName=DNS:nextcoop.tech,DNS:*.nextcoop.tech'],check=True,capture_output=True)
key.chmod(0o600)
subprocess.run(['systemctl','daemon-reload'],check=True)
subprocess.run(['systemd-analyze','verify',*[str(Path('/etc/systemd/system')/n) for n in expected if n.endswith(('.service','.timer'))]],check=True,capture_output=True)
print(json.dumps({'staging_created':True,'csr':csr.read_text(),'operator':{'email':'operator@nextcoop.tech','password':operator},'demo':{'email':'demo@nextcoop.tech','password':demo},'timers_enabled':False,'public_traffic_changed':False}))
'''
    result = subprocess.run(SSH + ['python3 -c ' + shlex.quote(remote)], input=json.dumps(data), text=True, capture_output=True, timeout=180)
    if result.returncode:
        raise SystemExit('Staging bootstrap failed; inspect only its private destination: ' + result.stderr[-1200:])
    report = json.loads(result.stdout)
    (PRIVATE / 'bootstrap.json').write_text(json.dumps(report, indent=2) + '\n')
    (PRIVATE / 'origin.csr').write_text(report['csr'])
    print(json.dumps({key: report[key] for key in ['staging_created','timers_enabled','public_traffic_changed']}))


if __name__ == '__main__':
    main()
