"""Authenticate synthetic staging accounts through existing application services."""
import json
from pathlib import Path
import shlex
import subprocess
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from bootstrap import SSH, PRIVATE

script = r'''
import json,sys,subprocess
sys.path.insert(0,'/srv/nexcoop/staging')
import host
host.validate()
fixture=json.loads((host.ROOT/'load-test-8000/fixture.json').read_text())
js="""
import assert from 'node:assert/strict';
const {db}=await import('./apps/backend/dist/lib/db.js');
const {stagingIdentityToken,stagingLocalIdentityEnabled}=await import('./apps/backend/dist/modules/onboarding/staging-local.js');
const {firebaseSignIn}=await import('./apps/backend/dist/modules/onboarding/service.js');
assert(stagingLocalIdentityEnabled());
let raw='';for await(const chunk of process.stdin)raw+=chunk;
const f=JSON.parse(raw);assert(f.slug==='loadtest8k');
const sessions=[];
try {for(const user of f.users){
 const idToken=await stagingIdentityToken({email:user.email,password:f.password});
 const signed=await firebaseSignIn({idToken},false,f.tenantId);
 assert(signed.next==='dashboard'&&signed.session.user.tenantId===f.tenantId);
 sessions.push({accessToken:signed.session.accessToken,refreshToken:signed.session.refreshToken});
}console.log(JSON.stringify(sessions));}finally{await db.$disconnect();}
"""
r=subprocess.run(['docker','exec','-i','nexcoop-staging-api','node','--input-type=module','-e',js],input=json.dumps(fixture),text=True,capture_output=True,timeout=240)
if r.returncode:
 host.write(host.ROOT/'load-test-8000/auth-error.log',r.stderr)
 raise RuntimeError('Synthetic account authentication failed; see private diagnostics')
sessions=json.loads(r.stdout);assert len(sessions)==100
print(json.dumps(sessions))
'''
r = subprocess.run(SSH+['python3 -c '+shlex.quote(script)],capture_output=True,text=True,timeout=270)
if r.returncode:
    (PRIVATE/'load-test-auth-error.log').write_text(r.stderr)
    raise SystemExit('Staging authentication failed; private diagnostics saved')
data=json.loads(r.stdout)
destination=PRIVATE/'load-test-auth.json'
destination.write_text(json.dumps(data));destination.chmod(0o600)
print(json.dumps({'authenticated_synthetic_staff':len(data),'login_rate_limits_unchanged':True}))
