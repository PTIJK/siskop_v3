import assert from 'node:assert/strict';
import https from 'node:https';
import {readFile,writeFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';

const directory='/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/private/staging';
const fixture=JSON.parse(await readFile(`${directory}/load-test-members-fixture.json`,'utf8'));
assert(fixture.slug==='loadtest8k'&&fixture.members.length===8000);
const mode=process.argv[2];assert(['preflight','burst'].includes(mode));
const root='nextcoop.tech',workspace='loadtest8k.nextcoop.tech';
const agent=new https.Agent({keepAlive:true,maxSockets:8});
const results=[];
function cookie(headers,prefix){const raw=(headers['set-cookie']??[]).find(s=>s.startsWith(prefix+'='));assert(raw);return raw.split(';')[0];}
async function post(host,path,body,jar){
 assert([root,workspace].includes(host)&&path.startsWith('/api/member-access/'));
 const payload=JSON.stringify(body),start=performance.now();
 const response=await new Promise((resolve,reject)=>{
  const req=https.request({hostname:host,path,method:'POST',agent,headers:{Origin:`https://${host}`,'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload),...(jar?{Cookie:jar}:{})}},res=>{
   let text='';res.on('data',chunk=>text+=chunk);res.on('error',reject);
   res.on('end',()=>{let data;try{data=JSON.parse(text);}catch{}resolve({status:res.statusCode,data,headers:res.headers});});
  });req.setTimeout(12000,()=>req.destroy(new Error('Central member request timeout')));req.on('error',reject);req.end(payload);
 });
 results.push({host,path,status:response.status,ms:Math.round(performance.now()-start),limit:response.headers['ratelimit-limit'],remaining:response.headers['ratelimit-remaining'],reset:response.headers['ratelimit-reset']});
 return response;
}
async function flow(member,replay=false){
 const signed=await post(root,'/api/member-access/login',{nik:member.nik,password:fixture.password});
 if(signed.status===429)return false;
 assert.equal(signed.status,200);assert.equal(signed.data.data.next,'tenant_redirect');
 const selection=cookie(signed.headers,'__session'),url=new URL(signed.data.data.startUrl);
 assert.equal(url.hostname,workspace);const attempt=url.searchParams.get('attempt');assert(attempt);
 const started=await post(workspace,'/api/member-access/start',{attempt});if(started.status===429)return false;assert.equal(started.status,200);
 const binding=cookie(started.headers,`siskop_member_handoff_${attempt}`),authorization=new URL(started.data.data.authorizeUrl);
 assert.equal(authorization.hostname,root);const state=new URLSearchParams(authorization.hash.slice(1)).get('state');assert(state);
 const authorized=await post(root,'/api/member-access/authorize',{attempt,state},selection);if(authorized.status===429)return false;assert.equal(authorized.status,200);
 const callback=new URL(authorized.data.data.callbackUrl);assert.equal(callback.hostname,workspace);
 const code=new URLSearchParams(callback.hash.slice(1)).get('code');assert(code);
 const redeemed=await post(workspace,'/api/member-access/redeem',{attempt,state,code},binding);if(redeemed.status===429)return false;
 assert.equal(redeemed.status,200);assert.equal(redeemed.data.data.member.id,member.id);
 if(replay)assert.equal((await post(workspace,'/api/member-access/redeem',{attempt,state,code},binding)).status,401);
 return true;
}
let completed=0;
try{
 for(let n=0;n<(mode==='preflight'?1:40);n++){if(!(await flow(fixture.members[n],mode==='preflight')))break;completed++;}
 const result={mode,public_central_login:true,completed_handoffs:completed,replay_blocked:mode==='preflight'?true:null,requests_per_complete_login:4,results};
 if(mode==='burst')assert(results.some(r=>r.status===429),'Rate-limit boundary not reached within bound');
 await writeFile(`${directory}/load-test-member-central-${mode}.json`,JSON.stringify(result,null,2),{mode:0o600});
 console.log(JSON.stringify(result));
}finally{agent.destroy();}
