"""Apply reviewed Hostinger staging capacity/proxy settings before the next CI release."""
import json
from pathlib import Path
import shlex
import subprocess

from bootstrap import SSH

REMOTE = r'''
import fcntl,json,re,secrets,sys,time
from pathlib import Path
sys.path.insert(0,'/srv/nexcoop/staging')
import host
from deploy import env_file
host.validate()
p=json.load(sys.stdin)
assert set(p)=={'compose.yaml','nginx.conf','cloudflare-real-ip.conf'}
assert p['compose.yaml'].count('cpus: 2\n')==2
assert 'server_name nextcoop.tech *.nextcoop.tech;' in p['nginx.conf']
with (host.ROOT/'state/deploy.lock').open('a') as lock:
 fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 api=env_file(host.ROOT/'secrets/api.env');web=env_file(host.ROOT/'secrets/web.env')
 assert api['SISKOP_HOSTING']=='hostinger-staging'
 assert '@postgres:5432/siskop_staging?' in api['DATABASE_URL']
 assert re.search(r'connection_limit=[36](?:&|$)',api['DATABASE_URL'])
 api['DATABASE_URL']=re.sub(r'connection_limit=[36](?=&|$)','connection_limit=6',api['DATABASE_URL'])
 edge=web.get('STAGING_EDGE_SECRET') or secrets.token_hex(32)
 assert re.fullmatch(r'[a-f0-9]{64}',edge)
 web['STAGING_EDGE_SECRET']=edge
 site=Path('/etc/nginx/sites-available/nexcoop-staging')
 main=Path('/etc/nginx/nginx.conf')
 nginx_main=main.read_text()
 assert len(re.findall(r'(?m)^\s*worker_connections (?:768|4096);',nginx_main))==1
 nginx_main=re.sub(r'(?m)^(\s*worker_connections )(?:768|4096);',r'\g<1>4096;',nginx_main)
 destinations={main:nginx_main,host.ROOT/'compose.yaml':p['compose.yaml'],site:p['nginx.conf'],
  host.ROOT/'cloudflare-real-ip.conf':p['cloudflare-real-ip.conf'],
  host.ROOT/'secrets/api.env':''.join(k+'='+v+'\n' for k,v in api.items()),
  host.ROOT/'secrets/web.env':''.join(k+'='+v+'\n' for k,v in web.items()),
  host.ROOT/'secrets/edge-proxy.conf':'proxy_set_header X-Siskop-Edge-Key "'+edge+'";\nproxy_set_header X-Siskop-Edge-Client-IP $remote_addr;\n'}
 originals={path:path.read_text() if path.exists() else None for path in destinations}
 backup=host.ROOT/'state'/('capacity-backup-'+str(time.time_ns()))
 backup.mkdir(mode=0o700)
 for i,(path,old) in enumerate(originals.items()):
  if old is not None:host.write(backup/str(i),old)
 host.write(backup/'paths.json',[str(path) for path in originals])
 try:
  for path,value in destinations.items():host.write(path,value)
  host.compose('config','--quiet')
  host.run(['nginx','-t'])
 except Exception:
  for path,old in originals.items():
   if old is None:path.unlink(missing_ok=True)
   else:host.write(path,old)
  raise
 host.run(['systemctl','reload','nginx'])
 # CPU quotas are ceilings, not reservations; both services share the host's two CPUs.
 for name in ['nexcoop-staging-postgres','nexcoop-staging-api']:
  host.run(['docker','update','--cpus','2',name])
 print(json.dumps({'host':'srv2242978','staging_only':True,'cpu_ceiling_each':2,'pool_connections_after_release':6,
  'edge_configured':True,'backup':str(backup),'application_restart':False}))
'''


def main():
    here = Path(__file__).resolve().parent
    payload = {name: (here / name).read_text() for name in ['compose.yaml', 'nginx.conf', 'cloudflare-real-ip.conf']}
    result = subprocess.run(SSH + ['python3 -c ' + shlex.quote(REMOTE)], input=json.dumps(payload),
                            capture_output=True, text=True, timeout=60)
    if result.returncode:
        raise SystemExit('Hostinger staging capacity configuration failed: ' + result.stderr[-800:])
    print(result.stdout)


if __name__ == '__main__':
    main()
