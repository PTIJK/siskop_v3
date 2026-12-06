import assert from 'node:assert/strict';
import https from 'node:https';
import http from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {performance,monitorEventLoopDelay} from 'node:perf_hooks';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {summarize,needsRefresh} from './run.mjs';

export function owned(result,member) {
  const items=Array.isArray(result)?result:[result];
  return items.every(item=>item&&(!Object.hasOwn(item,'memberId')||item.memberId===member.id));
}

async function main() {
 const [mode,countText,secondsText,label]=process.argv.slice(2);
 const amount=Number(countText),seconds=Number(secondsText);
 assert(['member-login','member-journey','member-portal','member-preflight'].includes(mode));
 assert(Number.isInteger(amount)&&amount>=1&&amount<=(['member-login','member-journey'].includes(mode)?40:4000));
 assert(seconds>=10&&seconds<=1200&&/^[a-z0-9-]+$/.test(label));
 const directory=process.env.SISKOP_LOAD_TEST_DIRECTORY??'/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/private/staging';
 const cooperative=process.env.SISKOP_LOAD_TEST_COOP;
 assert(cooperative===undefined||/^(?:0[1-9]|1[0-3])$/.test(cooperative));
 const suffix=cooperative?`-${cooperative}`:'';
 const setup=JSON.parse(await readFile(`${directory}/load-test-session${suffix}.json`,'utf8'));
 const fixture=JSON.parse(await readFile(`${directory}/load-test-members-fixture${suffix}.json`,'utf8'));
 assert(setup.mail_blocked&&fixture.slug===(cooperative?`loadtest13-${cooperative}`:'loadtest8k')&&(fixture.registeredMembers??fixture.members.length)===(cooperative?500:8000));
 const hostname=`${setup.fixture.slug}.nextcoop.tech`;
 const originOnly=process.env.SISKOP_MEMBER_LOAD_ORIGIN==='1';
 const transport=originOnly?http:https;
 const agent=new transport.Agent({keepAlive:true,maxSockets:originOnly?8:2048,maxFreeSockets:originOnly?8:2048});
 let sessions={};try{sessions=JSON.parse(await readFile(`${directory}/load-test-members-auth${suffix}.json`,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
 const byId=new Map(fixture.members.map(m=>[m.id,m]));
 const renewing=new Map(),rows=[],errors=[];
 let stopping=false,dropped=0,inflight=0,offered=0,stopReason=null,completedJourneys=0;
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 async function request(path,{member,body,category='read',record=true,cookie}={}) {
  assert(body===undefined?path.startsWith('/api/member/')||path==='/api/member-auth/me':['/api/member-auth/login','/api/member-auth/refresh'].includes(path));
  if(member&&body===undefined&&needsRefresh(sessions[member.id].accessToken)){
   if(!renewing.has(member.id))renewing.set(member.id,refresh(member).finally(()=>renewing.delete(member.id)));
   if(!(await renewing.get(member.id)))return {ok:false,status:401};
  }
  const start=performance.now(),payload=body===undefined?undefined:JSON.stringify(body),trace=randomUUID(),timing={};
  const result=await new Promise(resolve=>{
   const req=transport.request({hostname:originOnly?'127.0.0.1':hostname,port:originOnly?18081:443,path,method:payload===undefined?'GET':'POST',agent,headers:{Host:hostname,Origin:`https://${hostname}`,'X-Loadtest-Id':trace,
    ...(originOnly&&setup.edgeSecret?{'X-Siskop-Edge-Key':setup.edgeSecret,'X-Siskop-Edge-Client-IP':`198.18.${Math.floor((member?fixture.members.indexOf(member):offered)%65535/256)}.${(member?fixture.members.indexOf(member):offered)%256}`} : {}),
    ...(member&&body===undefined?{Authorization:`Bearer ${sessions[member.id].accessToken}`} : {}),
    ...(cookie?{Cookie:cookie}:{}),...(payload===undefined?{}:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)})}},res=>{
     timing.headers_ms=performance.now()-start;
     const chunks=[];let bytes=0;
     res.on('data',chunk=>{bytes+=chunk.length;if(bytes<=2*1024*1024)chunks.push(chunk);else req.destroy(new Error('Response too large'));});
     res.on('error',error=>resolve({ok:false,status:res.statusCode,error:error.message}));
     res.on('end',()=>{let data=null;try{data=JSON.parse(Buffer.concat(chunks));}catch{}
      resolve({ok:res.statusCode>=200&&res.statusCode<300&&data?.success===true,status:res.statusCode,data,headers:res.headers,bytes});});
   });
   req.once('socket',socket=>{
    timing.reused_socket=req.reusedSocket;
    if(!req.reusedSocket){socket.once('lookup',()=>timing.dns_ms=performance.now()-start);socket.once('connect',()=>timing.tcp_ms=performance.now()-start);socket.once('secureConnect',()=>timing.tls_ms=performance.now()-start);}
   });
   req.setTimeout(12000,()=>req.destroy(new Error('Request timeout')));
   req.on('error',error=>resolve({ok:false,status:0,error:error.message}));req.end(payload);
  });
  if(result.ok&&member&&body===undefined){
   if(path==='/api/member-auth/me')assert.equal(result.data.data.id,member.id,'Wrong member profile');
   else assert(owned(result.data.data,member),'Another member\'s data leaked');
  }
  if(record){
   const row={ts:Date.now(),category,path:path.replace(/c[a-z0-9]{24}/g,':id').split('?')[0],ms:performance.now()-start,status:result.status,ok:result.ok,bytes:result.bytes??0,trace,timing};
   rows.push(row);
   if(!row.ok&&errors.length<100){const error={...row,error:result.data?.error??result.error,edge_challenge:result.headers?.['cf-mitigated']==='challenge',retry_after:result.headers?.['retry-after']};errors.push(error);if(errors.length<=5)console.log(JSON.stringify({request_error:error}));}
  }
  return result;
 }
 function refreshCookie(headers) {
  const token=(headers?.['set-cookie']??[]).map(s=>s.match(/^siskop_member_refresh_token=([^;]+)/)?.[1]).find(Boolean);
  return token?`siskop_member_refresh_token=${token}`:undefined;
 }
 async function login(member,record=true) {
  const r=await request('/api/member-auth/login',{body:{nik:member.nik,password:fixture.password},category:'login',record});
  if(r.ok){assert(r.data.data.member.id===member.id&&r.data.data.member.mustChangePassword===false);
   const cookie=refreshCookie(r.headers);assert(cookie,'Member login did not set its host-only refresh cookie');
   sessions[member.id]={accessToken:r.data.data.accessToken,cookie};
   if(mode==='member-journey'&&record){
    const paths=['/api/member/dashboard','/api/member/savings',`/api/member/savings/${member.savings[0].id}/transactions`,'/api/member/loans',
      ...(member.loans.length?[`/api/member/loans/${member.loans[0].id}`]:[])];
    const follow=await Promise.all(paths.map(path=>request(path,{member})));
    if(follow.every(result=>result.ok))completedJourneys++;else return {...r,ok:false};
   }
  }
  return r;
 }
 async function refresh(member,record=true) {
  const r=await request('/api/member-auth/refresh',{body:{},cookie:sessions[member.id].cookie,category:'auth',record});
  if(r.ok){sessions[member.id]={accessToken:r.data.data.accessToken,cookie:refreshCookie(r.headers)??sessions[member.id].cookie};}
  return r.ok;
 }
 if(mode==='member-preflight') {
  const a=fixture.members[0],b=fixture.members[1];assert((await login(a,false)).ok&&(await login(b,false)).ok);
  for(const path of ['/api/member/dashboard','/api/member/savings','/api/member/loans','/api/member-auth/me'])assert((await request(path,{member:a,record:false})).ok);
  const own=await request(`/api/member/loans/${a.loans[0].id}`,{member:a,record:false});assert(own.ok&&own.data.data.payments.length>=6);
  const foreign=await request(`/api/member/savings/${b.savings[0].id}`,{member:a,record:false});assert(foreign.status===404);
  const foreignLoan=await request(`/api/member/loans/${b.loans[0].id}`,{member:a,record:false});assert(foreignLoan.status===404);
  const statement=await request(`/api/member/savings/${a.savings[0].id}/statement`,{member:a,record:false});assert(statement.ok&&statement.data.data.rows.every(row=>row.createdByName===null));
  const anonymous=await request('/api/member/dashboard',{record:false});assert(anonymous.status===401);
  const evidence={member_login:true,own_savings:true,own_loan_payment_history:true,other_members_savings_blocked:true,other_members_loans_blocked:true,anonymous_blocked:true,statement_staff_names_hidden:true};
  await writeFile(`${directory}/load-test-member-workspace-preflight.json`,JSON.stringify(evidence),{mode:0o600});
  console.log(JSON.stringify(evidence));
  await writeFile(`${directory}/load-test-members-auth${suffix}.json`,JSON.stringify(sessions),{mode:0o600});agent.destroy();return;
 }
 let members=[];
 if(mode==='member-portal'){
  for(const id of Object.keys(sessions))if(byId.has(id)&&members.length<amount)members.push(byId.get(id));
  for(let n=0;members.length<amount&&n<fixture.members.length;n++){
   const member=fixture.members[n*17%fixture.members.length];
   if(!sessions[member.id]){assert((await login(member,false)).ok,'Portal bootstrap login failed');members.push(member);}
  }
  assert(members.length===amount);
  for(const member of members)if(needsRefresh(sessions[member.id].accessToken))assert(await refresh(member,false),'Warmup refresh failed');
 }
 await delay(Math.max(0,Number(process.env.SISKOP_LOAD_TEST_START_AT??0)-Date.now()));
 const loop=monitorEventLoopDelay({resolution:20});loop.enable();
 const cpuStart=process.cpuUsage(),start=performance.now(),end=start+seconds*1000;
 process.on('SIGINT',()=>{stopping=true;stopReason='operator_interrupted';});process.on('SIGTERM',()=>{stopping=true;stopReason='operator_interrupted';});
 const progress=setInterval(()=>{
  const recent=rows.filter(r=>r.ts>Date.now()-20000);
  if(recent.length>=30&&recent.filter(r=>!r.ok).length/recent.length>.05&&performance.now()<end){stopping=true;stopReason='unexpected_failure_rate';}
  console.log(JSON.stringify({progress:label,elapsed_s:Math.round((performance.now()-start)/1000),requests:rows.length,errors:rows.filter(r=>!r.ok).length,inflight,dropped,stopping}));
 },20000);
 if(['member-login','member-journey'].includes(mode)){
  const pending=new Set();let sequence=0;
  while(performance.now()<end&&!stopping){
   await delay(Math.max(0,start+sequence*1000/amount-performance.now()));
   if(performance.now()>=end||stopping)break;offered++;
   if(inflight>=200)dropped++;
   else{inflight++;const member=fixture.members[sequence*17%fixture.members.length];const task=login(member).finally(()=>{inflight--;pending.delete(task);});pending.add(task);}
   sequence++;
  }
  await Promise.all(pending);
 } else await Promise.all(members.map(async(member,user)=>{
  await delay(user*5);let sequence=0;
  while(performance.now()<end&&!stopping){
   offered++;inflight++;
   const k=(user+sequence++)%10,saving=member.savings[k%2].id;
   const path=k===0||k===9?'/api/member/dashboard':k===1?'/api/member/savings':k===2?`/api/member/savings/${saving}`
    :k===3?`/api/member/savings/${saving}/transactions?limit=20`:k===4?`/api/member/savings/${saving}/statement`
    :k===5?'/api/member/loans':(k===6||k===8)&&member.loans.length?`/api/member/loans/${member.loans[0].id}`:'/api/member-auth/me';
   try{const r=await request(path,{member});if(r.ok&&path.includes('/loans/'))assert(r.data.data.payments.length>=6);}finally{inflight--;}
   await delay(2000+((user*127+sequence*113)%3000));
  }
 }));
 clearInterval(progress);loop.disable();agent.destroy();
 const elapsed=(performance.now()-start)/1000,requests=summarize(rows),cpu=process.cpuUsage(cpuStart);
 const pass=rows.length>0&&requests.all.failed/rows.length<.005&&!stopping&&dropped===0&&
  Object.entries(requests).every(([key,value])=>key==='all'||value.p95<(key==='login'?2000:1000));
 const result={profile:'member',label,mode,workload:'member-portal-v1-auto-refresh',amount,seconds,elapsed_s:elapsed,public_route:!originOnly,
  started_utc:new Date(Date.now()-elapsed*1000).toISOString(),commit:setup.commit,requests_per_second:rows.length/elapsed,
  actions_per_second:rows.length/elapsed,offered,dropped,pass,stopped_early:stopping,stop_reason:stopReason,requests,actions:requests,errors,
  completed_journeys:completedJourneys,completed_journeys_per_second:completedJourneys/elapsed,
  unique_authenticated_members:Object.keys(sessions).length,generator:{cpu_seconds:(cpu.user+cpu.system)/1e6,event_loop_p99_ms:loop.percentile(99)/1e6},rows};
 await writeFile(`${directory}/load-test-members-auth${suffix}.json`,JSON.stringify(sessions),{mode:0o600});
 await writeFile(`${directory}/load-test-${label}.json`,JSON.stringify(result),{mode:0o600});
 const {rows:omit,...summary}=result;console.log(JSON.stringify(summary,null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
