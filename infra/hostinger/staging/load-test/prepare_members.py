"""Activate only the synthetic 8,000-member fixture with normal password hashing."""
import json
from pathlib import Path
import shlex
import subprocess
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from bootstrap import SSH,PRIVATE
script=r'''
import json,sys,subprocess
sys.path.insert(0,'/srv/nexcoop/staging')
import host
host.validate()
root=host.ROOT/'load-test-8000'
fixture=json.loads((root/'fixture.json').read_text())
js="""
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
const {db}=await import('./apps/backend/dist/lib/db.js');
const {stagingLocalIdentityEnabled}=await import('./apps/backend/dist/modules/onboarding/staging-local.js');
const {activatePortalAccess,changeMemberPassword}=await import('./apps/backend/dist/modules/member-auth/service.js');
const {getTenantEntitlements}=await import('./apps/backend/dist/lib/pricing/entitlements.js');
assert(stagingLocalIdentityEnabled());
let raw='';for await(const chunk of process.stdin)raw+=chunk;
const f=JSON.parse(raw);assert(f.slug==='loadtest8k');
try{
 const tenant=await db.tenant.findUniqueOrThrow({where:{id:f.tenantId}});
 assert(tenant.slug==='loadtest8k'&&tenant.registrationNo==='SYNTHETIC-LOADTEST-8000');
 const entitlements=await getTenantEntitlements(f.tenantId);assert(entitlements?.hasFeature('member_portal'),'Fixture needs its licensed member portal');
 assert((await db.member.count({where:{tenantId:f.tenantId}}))===8000);
 const first=await db.member.findFirstOrThrow({where:{tenantId:f.tenantId},orderBy:{memberId:'asc'}});
 const password=randomBytes(24).toString('base64url');
 const activation=await activatePortalAccess(f.tenantId,first.id);
 await changeMemberPassword(first.id,f.tenantId,activation.defaultPassword,password);
 const verified=await db.member.findUniqueOrThrow({where:{id:first.id,tenantId:f.tenantId}});
 assert(verified.passwordHash?.startsWith('$2')&&verified.mustChangePassword===false);
 await db.member.updateMany({where:{tenantId:f.tenantId},data:{passwordHash:verified.passwordHash,mustChangePassword:false}});
 const members=await db.member.findMany({where:{tenantId:f.tenantId},orderBy:{memberId:'asc'},select:{id:true,nik:true,savings:{select:{id:true}},loans:{select:{id:true}}}});
 assert(members.length===8000&&members.every(m=>m.nik?.startsWith('99000000')&&m.savings.length===2));
 console.log(JSON.stringify({slug:f.slug,tenantId:f.tenantId,password,members}));
}finally{await db.$disconnect();}
"""
path=root/'members-fixture.json'
if not path.exists():
 r=subprocess.run(['docker','exec','-i','nexcoop-staging-api','node','--input-type=module','-e',js],input=json.dumps(fixture),text=True,capture_output=True,timeout=120)
 if r.returncode:
  host.write(root/'members-prepare-error.log',r.stderr)
  raise RuntimeError('Member fixture preparation failed; inspect private diagnostics')
 host.write(path,json.loads(r.stdout))
print(path.read_text())
'''
r=subprocess.run(SSH+['python3 -c '+shlex.quote(script)],capture_output=True,text=True,timeout=150)
if r.returncode:
 (PRIVATE/'load-test-members-prepare-error.log').write_text(r.stderr)
 raise SystemExit('Member fixture preparation failed; private diagnostics saved')
data=json.loads(r.stdout)
path=PRIVATE/'load-test-members-fixture.json';path.write_text(json.dumps(data));path.chmod(0o600)
print(json.dumps({'activated_synthetic_members':len(data['members']),'members_with_loans':sum(bool(m['loans']) for m in data['members']),'email_sent':False}))
