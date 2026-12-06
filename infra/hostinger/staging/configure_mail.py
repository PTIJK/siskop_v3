"""Enable staging mail through the host's Resend-only proxy; keep API egress closed."""
import json
from pathlib import Path
import shlex
import subprocess

from bootstrap import SSH


def main():
    source = r'''
import json,socket
from pathlib import Path
assert socket.gethostname()=='vmi3303548'
env=dict(line.split('=',1) for line in Path('/srv/siskop/staging/secrets/api.env').read_text().splitlines() if line and not line.startswith('#'))
print(json.dumps({name:env[name] for name in ['RESEND_API_KEY','RESEND_FROM_EMAIL']}))
'''
    result = subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
        '-o', 'ConnectTimeout=10', 'sentryxmonitor', 'python3 -c ' + shlex.quote(source)], capture_output=True, text=True, timeout=30)
    if result.returncode:
        raise RuntimeError('Cannot read the existing infra mail configuration')
    payload = json.loads(result.stdout)
    here = Path(__file__).resolve().parent
    payload.update(template=(here / 'mail-relay.conf.template').read_text(), compose=(here / 'compose.yaml').read_text())
    remote = r'''
import fcntl,ipaddress,json,os,re,secrets,subprocess,sys
from pathlib import Path
from urllib.request import Request,urlopen
from urllib.error import HTTPError
sys.path.insert(0,'/srv/nexcoop/staging')
import host
from deploy import env_file
os.umask(0o077);host.validate()
p=json.load(sys.stdin)
assert set(p)=={'RESEND_API_KEY','RESEND_FROM_EMAIL','template','compose'}
assert re.fullmatch(r're_[A-Za-z0-9_-]{12,256}',p['RESEND_API_KEY'])
assert re.fullmatch(r'[^\r\n]{3,254}',p['RESEND_FROM_EMAIL'])
with (host.ROOT/'state/deploy.lock').open('a') as lock:
 fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 network=json.loads(host.run(['docker','network','inspect',host.NETWORK]))[0]
 assert network['Internal'] and network['Name']==host.NETWORK
 assert len(network['IPAM']['Config'])==1
 subnet=ipaddress.IPv4Network(network['IPAM']['Config'][0]['Subnet'])
 gateway=ipaddress.IPv4Address(network['IPAM']['Config'][0]['Gateway'])
 assert subnet.is_private and subnet.prefixlen>=16 and gateway in subnet
 bridge='br-'+network['Id'][:12];assert re.fullmatch(r'br-[a-f0-9]{12}',bridge)
 resolver=next(line.split()[1] for line in Path('/etc/resolv.conf').read_text().splitlines() if line.startswith('nameserver '))
 ipaddress.ip_address(resolver)
 env=env_file(host.ROOT/'secrets/api.env');assert not env.get('RESEND_API_KEY')
 token=env.get('STAGING_MAIL_TOKEN') or secrets.token_hex(32);assert re.fullmatch('[a-f0-9]{64}',token)
 config=p['template']
 for key,value in {'GATEWAY':str(gateway),'SUBNET':str(subnet),'RESOLVER':resolver,'TOKEN':token,'API_KEY':p['RESEND_API_KEY']}.items():
  config=config.replace('@@'+key+'@@',value)
 assert '@@' not in config
 site=Path('/etc/nginx/sites-available/nexcoop-staging-mail')
 enabled=Path('/etc/nginx/sites-enabled/nexcoop-staging-mail')
 assert not site.is_symlink() and (not enabled.exists() or enabled.resolve()==site)
 previous=site.read_text() if site.exists() else None
 host.write(site,config)
 if not enabled.exists():enabled.symlink_to(site)
 try:host.run(['nginx','-t'])
 except Exception:
  if previous is None:enabled.unlink();site.unlink()
  else:host.write(site,previous)
  raise
 host.run(['ufw','allow','in','on',bridge,'from',str(subnet),'to',str(gateway),'port','8082','proto','tcp','comment','NexCoop staging Resend relay'])
 host.run(['systemctl','reload','nginx'])
 with urlopen('http://'+str(gateway)+':8082/health',timeout=5) as response:
  assert json.load(response)=={'status':'ok','service':'staging-mail-relay'}
 try:urlopen(Request('http://'+str(gateway)+':8082/emails',data=b'{}',headers={'Content-Type':'application/json'}),timeout=5)
 except HTTPError as error:assert error.code==403
 else:raise RuntimeError('Unauthenticated relay request was accepted')
 try:urlopen('http://'+str(gateway)+':8082/domains',timeout=5)
 except HTTPError as error:assert error.code==404
 else:raise RuntimeError('The relay must expose only the send endpoint')
 env.update(STAGING_MAIL_TOKEN=token,RESEND_FROM_EMAIL=p['RESEND_FROM_EMAIL'])
 host.write(host.ROOT/'secrets/api.env',''.join(k+'='+v+'\n' for k,v in env.items()))
 compose=env_file(host.ROOT/'compose.env');compose['STAGING_MAIL_GATEWAY']=str(gateway)
 host.write(host.ROOT/'compose.env',''.join(k+'='+v+'\n' for k,v in compose.items()))
 host.write(host.ROOT/'compose.yaml',p['compose'])
 host.compose('config','--quiet')
 print(json.dumps({'relay_private_gateway':str(gateway),'port':8082,'from':p['RESEND_FROM_EMAIL'],'api_internet_access_opened':False,'resend_key_in_api':False,'production_modified':False,'activation':'next staging CI deployment'}))
'''
    result = subprocess.run(SSH + ['python3 -c ' + shlex.quote(remote)], input=json.dumps(payload),
        capture_output=True, text=True, timeout=90)
    if result.returncode:
        raise RuntimeError('Staging mail setup failed; sensitive diagnostics withheld')
    print(result.stdout.strip())


if __name__ == '__main__':
    main()
