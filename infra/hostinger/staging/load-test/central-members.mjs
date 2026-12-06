import assert from 'node:assert/strict';
import https from 'node:https';
import http from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';

const directory=process.env.SISKOP_LOAD_TEST_DIRECTORY??'/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/private/staging';
const fixture=JSON.parse(await readFile(`${directory}/load-test-members-fixture.json`,'utf8'));
assert(fixture.slug==='loadtest8k'&&fixture.members.length===8000);
const mode=process.argv[2];assert(['preflight','burst','distributed','load'].includes(mode));
const root='nextcoop.tech',workspace='loadtest8k.nextcoop.tech';
const setup=JSON.parse(await readFile(`${directory}/load-test-session.json`,'utf8'));
const originOnly=['distributed','load'].includes(mode);
assert(setup.mail_blocked&&(!originOnly||setup.edgeSecret));

const transport=originOnly?http:https;
const agent=new transport.Agent({keepAlive:true,maxSockets:8});
const results=[];
function cookie(headers,prefix){const raw=(headers['set-cookie']??[]).find(s=>s.startsWith(prefix+'='));assert(raw);return raw.split(';')[0];}
async function post(host,path,body,jar,clientIp){
 assert([root,workspace].includes(host)&&path.startsWith('/api/member-access/'));
 const payload=JSON.stringify(body),start=performance.now();
 const response=await new Promise((resolve,reject)=>{
  const req=transport.request({hostname:originOnly?'127.0.0.1':host,port:originOnly?18081:443,path,method:'POST',agent,headers:{Host:host,...(originOnly?{'X-Siskop-Edge-Key':setup.edgeSecret,'X-Siskop-Edge-Client-IP':clientIp}:{}),Origin:`https://${host}`,'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload),...(jar?{Cookie:jar}:{})}},res=>{
   let text='';res.on('data',chunk=>text+=chunk);res.on('error',reject);
   res.on('end',()=>{let data;try{data=JSON.parse(text);}catch{}resolve({status:res.statusCode,data,headers:res.headers});});
  });req.setTimeout(12000,()=>req.destroy(new Error('Central member request timeout')));req.on('error',reject);req.end(payload);
 });
 results.push({host,path,status:response.status,ms:Math.round(performance.now()-start),limit:response.headers['ratelimit-limit'],remaining:response.headers['ratelimit-remaining'],reset:response.headers['ratelimit-reset']});
 return response;
}
async function flow(member,replay=false,clientIp){
 const signed=await post(root,'/api/member-access/login',{nik:member.nik,password:fixture.password},undefined,clientIp);
 if(signed.status===429)return false;
 assert.equal(signed.status,200);assert.equal(signed.data.data.next,'tenant_redirect');
 const selection=cookie(signed.headers,'__session'),url=new URL(signed.data.data.startUrl);
 assert.equal(url.hostname,workspace);const attempt=url.searchParams.get('attempt');assert(attempt);
 const started=await post(workspace,'/api/member-access/start',{attempt},undefined,clientIp);if(started.status===429)return false;assert.equal(started.status,200);
 const binding=cookie(started.headers,`siskop_member_handoff_${attempt}`),authorization=new URL(started.data.data.authorizeUrl);
 assert.equal(authorization.hostname,root);const state=new URLSearchParams(authorization.hash.slice(1)).get('state');assert(state);
 const authorized=await post(root,'/api/member-access/authorize',{attempt,state},selection,clientIp);if(authorized.status===429)return false;assert.equal(authorized.status,200);
 const callback=new URL(authorized.data.data.callbackUrl);assert.equal(callback.hostname,workspace);
 const code=new URLSearchParams(callback.hash.slice(1)).get('code');assert(code);
 const redeemed=await post(workspace,'/api/member-access/redeem',{attempt,state,code},binding,clientIp);if(redeemed.status===429)return false;
 assert.equal(redeemed.status,200);assert.equal(redeemed.data.data.member.id,member.id);
 if(replay)assert.equal((await post(workspace,'/api/member-access/redeem',{attempt,state,code},binding,clientIp)).status,401);
 return true;
}
let completed=0;
try{
 if(mode==='load'){
  const rate=Number(process.argv[3]),seconds=Number(process.argv[4]);
  assert([5,10,20,30,40].includes(rate)&&seconds>=30&&seconds<=120&&seconds*rate<=8000);
  agent.maxSockets=256;
  const start=performance.now(),pending=new Set(),flows=[];
  for(let n=0;n<rate*seconds;n++){
   await new Promise(resolve=>setTimeout(resolve,Math.max(0,start+n*1000/rate-performance.now())));
   const ip=`198.19.${Math.floor(n/256)}.${n%256}`,began=performance.now();
   const task=flow(fixture.members[n],false,ip).then(ok=>flows.push({ok,ms:performance.now()-began})).finally(()=>pending.delete(task));
   pending.add(task);
   if(pending.size>200){await Promise.all(pending);break;}
  }
  await Promise.all(pending);
  const elapsed=(performance.now()-start)/1000,sorted=flows.map(f=>f.ms).sort((a,b)=>a-b);
  const output={mode,rate,seconds,elapsed,completed:flows.filter(f=>f.ok).length,offered:rate*seconds,
   failed_requests:results.filter(r=>r.status!==200).length,simulated_client_ips:true,public_route:false,
   p95:sorted[Math.ceil(sorted.length*.95)-1],p99:sorted[Math.ceil(sorted.length*.99)-1],actual_flows_per_second:flows.length/elapsed};
  output.pass=output.completed===output.offered&&output.failed_requests===0&&output.p95<2000;
  await writeFile(`${directory}/capacity-central-${rate}.json`,JSON.stringify({...output,results}),{mode:0o600});
  console.log(JSON.stringify(output));
 }else for(let n=0;n<(mode==='preflight'?1:40);n++){if(!(await flow(fixture.members[n],mode==='preflight',`198.19.0.${n+1}`)))break;completed++;}
 if(mode!=='load'){
 const result={mode,public_central_login:!originOnly,simulated_client_ips:originOnly?40:1,completed_handoffs:completed,replay_blocked:mode==='preflight'?true:null,requests_per_complete_login:4,results};
 if(mode==='distributed')assert.equal(completed,40,'Different client IPs must not share a rate-limit bucket');
 if(mode==='burst')assert(results.some(r=>r.status===429),'Rate-limit boundary not reached within bound');
 await writeFile(`${directory}/load-test-member-central-${mode}.json`,JSON.stringify(result,null,2),{mode:0o600});
 console.log(JSON.stringify(result));
}
}finally{agent.destroy();}
