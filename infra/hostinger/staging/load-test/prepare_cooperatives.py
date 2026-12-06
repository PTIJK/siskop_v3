"""Build the target 13 x 500 synthetic-member profile on Hostinger staging only."""
import json
from pathlib import Path
import shlex
import subprocess
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from bootstrap import SSH, PRIVATE

REMOTE = r'''
import json,subprocess,sys
from urllib.request import Request,urlopen
from urllib.error import HTTPError
sys.path.insert(0,'/srv/nexcoop/staging')
import host
host.validate()
p=json.load(sys.stdin)
network=json.loads(host.run(['docker','network','inspect',host.NETWORK]))[0]
gateway=network['IPAM']['Config'][0]['Gateway']
try:urlopen(Request('http://'+gateway+':8082/emails',data=b'{}'),timeout=5);raise AssertionError('Mail not blocked')
except HTTPError as e:assert e.code==503
root=host.ROOT/'load-test-8000'
original=json.loads((root/'members-fixture.json').read_text())
fixtures=[]
for n in range(1,14):
 coop=f'{n:02d}'
 path=root/('cooperative-'+coop+'.json')
 if path.exists():data=json.loads(path.read_text())
 else:
  r=subprocess.run(['docker','exec','-i','-e','SISKOP_LOAD_TEST=8000','-e','SISKOP_LOAD_TEST_COOP='+coop,'nexcoop-staging-api','node','--input-type=module'],input=p['seed'],capture_output=True,text=True,timeout=300)
  if r.returncode:
   host.write(root/'cooperatives-error.log',r.stderr)
   raise RuntimeError('Synthetic cooperative seed failed; private diagnostics saved')
  data=json.loads(r.stdout)
  host.write(path,data)
 assert data['slug']=='loadtest13-'+coop and len(data['users'])==10
 fixtures.append(data)
js=r"""
import assert from 'node:assert/strict';
const {db}=await import('./apps/backend/dist/lib/db.js');
const {stagingIdentityToken,stagingLocalIdentityEnabled}=await import('./apps/backend/dist/modules/onboarding/staging-local.js');
const {firebaseSignIn}=await import('./apps/backend/dist/modules/onboarding/service.js');
assert(stagingLocalIdentityEnabled());
let raw='';for await(const chunk of process.stdin)raw+=chunk;
const {fixtures,original}=JSON.parse(raw),output=[];
try {
 const first=await db.member.findUniqueOrThrow({where:{id:original.members[0].id,tenantId:original.tenantId}});
 assert(first.passwordHash?.startsWith('$2')&&!first.mustChangePassword);
 for(const f of fixtures){
  const t=await db.tenant.findUniqueOrThrow({where:{id:f.tenantId}});
  assert(/^loadtest13-(0[1-9]|1[0-3])$/.test(t.slug)&&t.registrationNo==='SYNTHETIC-LOADTEST-'+t.slug);
  assert.equal(await db.member.count({where:{tenantId:t.id}}),500);
  await db.member.updateMany({where:{tenantId:t.id},data:{passwordHash:first.passwordHash,mustChangePassword:false}});
  const members=await db.member.findMany({where:{tenantId:t.id},orderBy:{memberId:'asc'},select:{id:true,nik:true,savings:{select:{id:true}},loans:{select:{id:true}}}});
  const sessions=[];
  for(const user of f.users){
   const idToken=await stagingIdentityToken({email:user.email,password:f.password});
   const signed=await firebaseSignIn({idToken},false,f.tenantId);
   assert(signed.next==='dashboard'&&signed.session.user.tenantId===f.tenantId);
   sessions.push({accessToken:signed.session.accessToken,refreshToken:signed.session.refreshToken});
  }
  output.push({fixture:f,memberFixture:{slug:f.slug,tenantId:f.tenantId,password:original.password,members},sessions});
 }
 console.log(JSON.stringify(output));
}finally{await db.$disconnect();}
"""
r=subprocess.run(['docker','exec','-i','nexcoop-staging-api','node','--input-type=module','-e',js],input=json.dumps({'fixtures':fixtures,'original':original}),capture_output=True,text=True,timeout=240)
if r.returncode:
 host.write(root/'cooperatives-auth-error.log',r.stderr)
 raise RuntimeError('Synthetic cooperative authentication failed; private diagnostics saved')
output=json.loads(r.stdout);assert len(output)==13
host.sql('ANALYZE "Member", "Saving", "SavingTransaction", "Loan", "LoanInstallment", "JournalEntry", "JournalLine", "Account";')
host.write(root/'cooperatives-prepared.json',output)
print(json.dumps(output))
'''

seed = Path(__file__).with_name('seed.mjs').read_text()
r = subprocess.run(SSH + ['python3 -c ' + shlex.quote(REMOTE)], input=json.dumps({'seed': seed}),
                   capture_output=True, text=True, timeout=1200)
if r.returncode:
    (PRIVATE/'cooperatives-error.log').write_text(r.stderr)
    raise SystemExit('Synthetic cooperative preparation failed; private diagnostics saved')
setup = json.loads((PRIVATE/'load-test-session.json').read_text())
for index, data in enumerate(json.loads(r.stdout), 1):
    suffix = f'-{index:02d}'
    for name, value in [('session', {**setup, 'fixture': data['fixture']}), ('auth', data['sessions']),
                        ('members-fixture', data['memberFixture'])]:
        path = PRIVATE/f'load-test-{name}{suffix}.json'
        path.write_text(json.dumps(value)); path.chmod(0o600)
print(json.dumps({'cooperatives': 13, 'members_each': 500, 'members': 6500, 'staff': 130, 'email_sent': False}))
