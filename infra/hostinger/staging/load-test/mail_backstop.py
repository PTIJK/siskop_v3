"""Keep only staging mail blocked while renewing a bounded load-test guard."""
import shlex
import subprocess
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from bootstrap import SSH
mode=sys.argv[1];assert mode in ['on','off','finish']
REMOTE=r'''
import fcntl,json,sys,subprocess
from urllib.request import Request,urlopen
from urllib.error import HTTPError
sys.path.insert(0,'/srv/nexcoop/staging')
import host
host.validate()
n=json.loads(host.run(['docker','network','inspect',host.NETWORK]))[0];assert n['Internal']
bridge='br-'+n['Id'][:12];gateway=n['IPAM']['Config'][0]['Gateway']
args=['INPUT','-i',bridge,'-d',gateway,'-p','tcp','--dport','8082','-m','comment','--comment','nexcoop-staging-loadtest-renewal','-j','REJECT']
path=host.ROOT/'load-test-8000/mail-backstop.json'
if MODE=='on':
 assert not path.exists() and subprocess.run(['iptables','-C',*args],capture_output=True).returncode!=0
 host.run(['iptables','-I','INPUT','1',*args[1:]]);host.write(path,args)
else:
 if MODE=='finish':
  lock=(host.ROOT/'state/deploy.lock').open('a')
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  assert 'load-test: disabled' not in __import__('pathlib').Path('/etc/nginx/sites-available/nexcoop-staging-mail').read_text()
 else:
  try:urlopen(Request('http://'+gateway+':8082/emails',data=b'{}'),timeout=5);raise AssertionError('Mail not blocked')
  except HTTPError as e:assert e.code==503
 assert json.loads(path.read_text())==args
 host.run(['iptables','-D',*args]);path.unlink()
print('Staging-only mail backstop '+MODE)
'''.replace('MODE',repr(mode))
r=subprocess.run(SSH+['python3 -c '+shlex.quote(REMOTE)],capture_output=True,text=True,timeout=30)
if r.returncode:raise SystemExit('Staging-only mail backstop operation failed')
print(r.stdout)
