"""Temporarily measure only synthetic traced requests; never log cookies or bodies."""
import shlex
import subprocess
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from bootstrap import SSH
mode=sys.argv[1];assert mode in ['enable','disable','collect']
REMOTE=r'''
import json,sys
from pathlib import Path
sys.path.insert(0,'/srv/nexcoop/staging')
import host
host.validate()
site=Path('/etc/nginx/sites-available/nexcoop-staging')
conf=Path('/etc/nginx/conf.d/nexcoop-staging-load.conf')
line='    access_log /srv/nexcoop/staging/load-test-8000/timing.ndjson nexcoop_staging_load if=$nexcoop_staging_load;\n'
if MODE=='enable':
 assert not conf.exists() and line not in site.read_text()
 host.write(conf,'map $http_x_loadtest_id $nexcoop_staging_load { default 0; ~^[a-f0-9-]+$ 1; }\nlog_format nexcoop_staging_load escape=json \'{"ts":"$msec","trace":"$http_x_loadtest_id","status":$status,"seconds":"$request_time","upstream_seconds":"$upstream_response_time","path":"$uri","ip":"$remote_addr"}\';\n')
 host.write(site,site.read_text().replace('    location / {',line+'    location / {'))
 host.run(['nginx','-t']);host.run(['systemctl','reload','nginx'])
 print('Staging-only timing enabled')
elif MODE=='disable':
 if conf.exists():
  host.write(site,site.read_text().replace(line,''));conf.unlink()
  host.run(['nginx','-t']);host.run(['systemctl','reload','nginx'])
 print('Staging-only timing removed')
else:
 import gzip,base64
 print(json.dumps({name:base64.b64encode(gzip.compress((host.ROOT/'load-test-8000'/file).read_bytes())).decode() for name,file in [('timing','timing.ndjson'),('metrics','metrics.ndjson')]}))
'''.replace('MODE',repr(mode))
r=subprocess.run(SSH+['python3 -c '+shlex.quote(REMOTE)],capture_output=True,text=True,timeout=120 if mode=='collect' else 30)
if r.returncode:raise SystemExit('Hostinger staging timing operation failed: '+r.stderr[-500:])
if mode=='collect':
 from bootstrap import PRIVATE
 import json,gzip,base64
 data=json.loads(r.stdout)
 for name,value in data.items():(PRIVATE/('capacity-'+name+'.ndjson')).write_bytes(gzip.decompress(base64.b64decode(value)))
 print('Private staging timing collected')
else:print(r.stdout)
