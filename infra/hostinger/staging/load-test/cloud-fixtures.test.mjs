import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
async function fixture(edit){
 const root=await mkdtemp(path.join(tmpdir(),'nexcoop-cloud-fixture-'));
 const env={...process.env,RUNNER_TEMP:root,SISKOP_LOAD_TEST_DIRECTORY:root+'/data',GITHUB_ENV:root+'/env'};
 for(let n=1;n<=13;n++){
  const data={setup:{mail_blocked:true,commit:'a'.repeat(40),fixture:{slug:`loadtest13-${String(n).padStart(2,'0')}`}},
   members:{registeredMembers:500,members:Array.from({length:50},(_,i)=>({id:String(i)}))},
   staff:Array.from({length:10},()=>({accessToken:'test-only-never-print',refreshToken:'test-only-never-print'})),memberAuth:{},deadline:Date.now()/1000+3600};
  if(edit)edit(data);
  // A single lease is shared by all synthetic workspaces.
  data.deadline=Math.floor(data.deadline/3600)*3600+3600;
  env[`NEXCOOP_LOAD_TEST_${String(n).padStart(2,'0')}`]=gzipSync(JSON.stringify(data)).toString('base64');
 }
 return {root,env};
}
test('unpacks only the synthetic 13-workspace cohort without logging tokens',async()=>{
 const {root,env}=await fixture();
 try{
  const r=spawnSync(process.execPath,[new URL('./cloud-fixtures.mjs',import.meta.url).pathname],{env,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);assert(!r.stdout.includes('test-only-never-print'));
  assert.equal(JSON.parse(await readFile(root+'/data/load-test-session-13.json','utf8')).fixture.slug,'loadtest13-13');
  assert.match(await readFile(root+'/env','utf8'),/^SISKOP_LOAD_TEST_DEADLINE=/);
 }finally{await rm(root,{recursive:true});}
});
test('rejects an infrastructure edge secret in a cloud fixture',async()=>{
 const {root,env}=await fixture(data=>{data.setup.edgeSecret='must-stay-on-hostinger';});
 try{
  const r=spawnSync(process.execPath,[new URL('./cloud-fixtures.mjs',import.meta.url).pathname],{env,encoding:'utf8'});
  assert.notEqual(r.status,0);assert(!r.stdout.includes('must-stay-on-hostinger'));
 }finally{await rm(root,{recursive:true});}
});
