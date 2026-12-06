"""Hold staging's maintenance lock, block mail, and restore controls on exit/EOF."""
import json
from pathlib import Path
import shlex
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from bootstrap import SSH, PRIVATE

REMOTE = r'''
import fcntl,json,os,select,subprocess,sys,time,threading
from pathlib import Path
sys.path.insert(0,'/srv/nexcoop/staging')
import host
from deploy import probe
host.validate()
root=host.ROOT/'load-test-8000'
root.mkdir(mode=0o700,exist_ok=True)
payload=json.loads(sys.stdin.readline())
assert set(payload)=={'seed'} and 'SISKOP_LOAD_TEST' in payload['seed']
with (host.ROOT/'state/deploy.lock').open('a') as lock:
 fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 config=Path('/etc/nginx/sites-available/nexcoop-staging-mail')
 original=config.read_text()
 assert original.count('location = /emails {')==1 and 'load-test: disabled' not in original
 timers=['nexcoop-staging-backup.timer','nexcoop-staging-daily.timer']
 active=[t for t in timers if subprocess.run(['systemctl','is-active','--quiet',t]).returncode==0]
 stopped=threading.Event()
 try:
  for t in active:host.run(['systemctl','stop',t])
  host.write(root/'mail-original.conf',original)
  host.write(config,original.replace('location = /emails {','location = /emails {\n        return 503; # load-test: disabled'))
  host.run(['nginx','-t']);host.run(['systemctl','reload','nginx'])
  from urllib.request import Request,urlopen
  from urllib.error import HTTPError
  network=json.loads(host.run(['docker','network','inspect',host.NETWORK]))[0]
  gateway=network['IPAM']['Config'][0]['Gateway']
  for attempt in range(20):
   try:urlopen(Request('http://'+gateway+':8082/emails',data=b'{}'),timeout=5);raise AssertionError('Mail not blocked')
   except HTTPError as e:
    if e.code==503:break
    assert e.code==403
   time.sleep(.25)
  else:raise AssertionError('Mail block did not become active')
  release=json.loads((host.ROOT/'state/last-deployed.json').read_text())
  address=probe(release['commit'])
  fixture=root/'fixture.json'
  if not fixture.exists():
   result=subprocess.run(['docker','exec','-i','-e','SISKOP_LOAD_TEST=8000','nexcoop-staging-api','node','--input-type=module'],input=payload['seed'],capture_output=True,text=True,timeout=360)
   if result.returncode:
    host.write(root/'seed-error.log',result.stdout+'\n'+result.stderr)
    raise RuntimeError('Seed failed; inspect private seed-error.log')
   host.write(fixture,json.loads(result.stdout))
  data=json.loads(fixture.read_text());assert data['slug']=='loadtest8k'
  assert host.sql('SELECT count(*) FROM "Member" WHERE "tenantId"=\''+data['tenantId']+'\';')=='8000'
  def monitor():
   with (root/'metrics.ndjson').open('a') as out:
    while not stopped.is_set():
     started=time.time()
     try:
      mem={k:int(v.strip().split()[0])*1024 for k,v in (line.split(':',1) for line in Path('/proc/meminfo').read_text().splitlines()) if k in ['MemAvailable','MemTotal']}
      stats=host.run(['docker','stats','--no-stream','--format','{{json .}}','nexcoop-staging-api','nexcoop-staging-postgres','nexcoop-staging-web'],text=True,timeout=8)
      pg=json.loads(host.sql("SELECT coalesce(json_agg(t),'[]') FROM (SELECT state,wait_event_type,wait_event,count(*) n FROM pg_stat_activity WHERE datname='siskop_staging' AND usename='siskop_runtime' GROUP BY 1,2,3) t;"))
      out.write(json.dumps({'ts':started,'memory':mem,'load':os.getloadavg(),'containers':[json.loads(s) for s in stats.splitlines()],'database':pg})+'\n');out.flush()
     except Exception as e:out.write(json.dumps({'ts':started,'monitor_error':str(e)})+'\n');out.flush()
     stopped.wait(max(0,5-(time.time()-started)))
  thread=threading.Thread(target=monitor,daemon=True);thread.start()
  print(json.dumps({'ready':True,'address':address,'commit':release['commit'],'mail_blocked':True,'fixture':data,'edgeSecret':dict(line.split('=',1) for line in (host.ROOT/'secrets/web.env').read_text().splitlines())['STAGING_EDGE_SECRET']}),flush=True)
  # EOF from the operator or a bounded session restores both mail and timers.
  readable,_,_=select.select([sys.stdin],[],[],3300)
  if readable:sys.stdin.readline()
 finally:
  stopped.set()
  config.write_text(original);config.chmod(0o600)
  host.run(['nginx','-t']);host.run(['systemctl','reload','nginx'])
  fcntl.flock(lock,fcntl.LOCK_UN)
  for t in active:host.run(['systemctl','start',t])
  host.write(root/'restored.json',{'utc':__import__('datetime').datetime.now(__import__('datetime').timezone.utc).isoformat(),'mail_config_restored':config.read_text()==original,'timers_restored':active})
  print(json.dumps({'restored':True}),flush=True)
'''


def start():
    PRIVATE.mkdir(exist_ok=True, parents=True)
    child = subprocess.Popen(SSH + ['python3 -u -c ' + shlex.quote(REMOTE)], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=(PRIVATE/'load-test-operator-error.log').open('w'), text=True)
    child.stdin.write(json.dumps({'seed': Path(__file__).with_name('seed.mjs').read_text()})+'\n')
    child.stdin.flush()
    return child


if __name__ == '__main__':
    child = start()
    try:
        ready = json.loads(child.stdout.readline())
        assert ready.get('ready') and ready.get('mail_blocked'), 'Session failed; inspect private operator diagnostics'
        (PRIVATE/'load-test-session.json').write_text(json.dumps(ready))
        (PRIVATE/'load-test-session.json').chmod(0o600)
        print(json.dumps({k:v for k,v in ready.items() if k not in ['fixture','edgeSecret']}),flush=True)
        sys.stdin.readline()
    finally:
        if child.poll() is None:
            child.stdin.write('finish\n');child.stdin.flush()
        print(child.communicate(timeout=40)[0])
