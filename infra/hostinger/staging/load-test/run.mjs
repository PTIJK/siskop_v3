import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { readFile, writeFile } from 'node:fs/promises';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b)=>a-b);
  return Math.round(sorted[Math.max(0,Math.ceil(sorted.length*p)-1)]*10)/10;
}
export function summarize(rows) {
  const result = {};
  for (const category of ['all',...new Set(rows.map(r=>r.category))]) {
    const selected = category==='all'?rows:rows.filter(r=>r.category===category);
    result[category] = { count:selected.length, failed:selected.filter(r=>!r.ok).length,
      p50:percentile(selected.map(r=>r.ms),.5),p95:percentile(selected.map(r=>r.ms),.95),p99:percentile(selected.map(r=>r.ms),.99),
      max: selected.length ? Math.round(selected.reduce((maximum,r)=>Math.max(maximum,r.ms),0)) : null };
  }
  return result;
}
export function needsRefresh(token,now=Date.now()) {
  const {exp}=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));
  assert(Number.isFinite(exp));
  return exp*1000-now<30000;
}

async function main() {
  const [amountText, durationText, label, mode='users'] = process.argv.slice(2);
  const amount=Number(amountText),seconds=Number(durationText);
  assert(Number.isInteger(amount)&&amount>=1&&amount<=100);
  assert(seconds>=10&&seconds<=1800&&/^[a-z0-9-]+$/.test(label)&&['users','arrival','pdf','dashboard','navigation'].includes(mode));
  const directory=process.env.SISKOP_LOAD_TEST_DIRECTORY??'/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/private/staging';
  const cooperative=process.env.SISKOP_LOAD_TEST_COOP;
  assert(cooperative===undefined||/^(?:0[1-9]|1[0-3])$/.test(cooperative));
  const suffix=cooperative?`-${cooperative}`:'';
  const setup=JSON.parse(await readFile(`${directory}/load-test-session${suffix}.json`,'utf8'));
  const auth=JSON.parse(await readFile(`${directory}/load-test-auth${suffix}.json`,'utf8'));
  assert(setup.mail_blocked&&setup.fixture.slug===(cooperative?`loadtest13-${cooperative}`:'loadtest8k')&&setup.address==='172.19.0.3');
  const f=setup.fixture,hostname=`${setup.fixture.slug}.nextcoop.tech`;
  const publicRoute=process.env.SISKOP_LOAD_TEST_PUBLIC==='1';
  const transport=publicRoute?https:http;
  const agent=new transport.Agent({keepAlive:true,maxSockets:publicRoute?128:8,maxFreeSockets:publicRoute?128:8});
  const rows=[],actions=[],errors=[];
  const dashboardLast=new Map();
  const renewing=new Map();
  let stopping=false,dropped=0,attempted=0,inflight=0;
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const loop=monitorEventLoopDelay({resolution:20});loop.enable();
  const processStart=process.cpuUsage();
  async function call(path,{user=0,body,category='read',extra={},record=true,binary=false}={}) {
    assert(/^\/api\/(members|savings|loans|dashboard|reports|auth)(\/|\?|$)/.test(path));
    if(path!=='/api/auth/refresh'&&needsRefresh(auth[user%auth.length].accessToken)) {
      if(!renewing.has(user))renewing.set(user,refresh(user,true).finally(()=>renewing.delete(user)));
      const renewed=await renewing.get(user);
      if(!renewed.ok)return renewed;
    }
    const started=performance.now();
    const session=auth[user%auth.length];
    const raw=body===undefined?undefined:JSON.stringify(body);
    const result=await new Promise(resolve=>{
      const req=transport.request({hostname:publicRoute?hostname:'127.0.0.1',port:publicRoute?443:18081,path,method:raw===undefined?'GET':'POST',agent,
        headers:{'X-Loadtest-Id':randomUUID(),...(!publicRoute&&setup.edgeSecret?{'X-Siskop-Edge-Key':setup.edgeSecret,'X-Siskop-Edge-Client-IP':`198.21.${Number(cooperative??0)}.${user+1}`} : {}),Host:hostname,Origin:`https://${hostname}`,Authorization:`Bearer ${session.accessToken}`,
          ...(raw===undefined?{}:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(raw)}),...extra}},res=>{
        const chunks=[];let bytes=0;
        res.on('data',chunk=>{bytes+=chunk.length;if(bytes<=8*1024*1024)chunks.push(chunk);else req.destroy(new Error('Response too large'));});
        res.on('end',()=>{let data=null;const buffer=Buffer.concat(chunks);try{data=JSON.parse(buffer);}catch{}
          resolve({status:res.statusCode,data,ok:res.statusCode>=200&&res.statusCode<300&&(binary?buffer.subarray(0,4).toString()==='%PDF':data?.success===true),headers:res.headers,bytes});});
      });
      req.setTimeout(12000,()=>req.destroy(new Error('Request timeout')));
      req.on('error',error=>resolve({status:0,ok:false,error:error.message}));
      req.end(raw);
    });
    const row={ts:Date.now(),category,path:path.replace(/c[a-z0-9]{24}/g,':id').split('?')[0],ms:performance.now()-started,status:result.status,ok:result.ok,bytes:result.bytes??0};
    if(record){rows.push(row);if(!row.ok&&errors.length<100){const error={...row,error:result.data?.error??result.error,
      edge_challenge:result.headers?.['cf-mitigated']==='challenge',retry_after:result.headers?.['retry-after']};errors.push(error);if(errors.length<=5)console.log(JSON.stringify({request_error:error}));}}
    return result;
  }
  // Renew actual application sessions; never change JWT lifetime or signing rules.
  async function refresh(user,record=false) {
    const r=await call('/api/auth/refresh',{user,body:{},record,category:'auth',extra:{Cookie:`siskop_refresh_token=${auth[user].refreshToken}`}});
    if(!r.ok||!r.data?.data?.accessToken)return {...r,ok:false};
    auth[user]={accessToken:r.data.data.accessToken,refreshToken:r.data.data.refreshToken??auth[user].refreshToken};
    const set=r.headers['set-cookie']??[];
    const token=set.map(c=>c.match(/^siskop_refresh_token=([^;]+)/)?.[1]).find(Boolean);
    if(token)auth[user].refreshToken=token;
    return r;
  }
  for(let user=0;user<Math.max(['users','navigation','pdf','dashboard'].includes(mode)?amount:100,1);user++)assert((await refresh(user)).ok,'Synthetic session refresh failed');
  await writeFile(`${directory}/load-test-auth${suffix}.json`,JSON.stringify(auth),{mode:0o600});
  await delay(Math.max(0,Number(process.env.SISKOP_LOAD_TEST_START_AT??0)-Date.now()));
  async function action(user,sequence) {
    attempted++;
    const started=performance.now(),index=(user*19+sequence*37)%f.members.length;
    const pick=(user*31+sequence*17)%100;
    let results=[],kind='read';
    if(mode==='pdf') {
      kind='pdf';results=[await call('/api/reports/financial/pdf',{user,category:kind,binary:true})];
    } else if(mode==='dashboard'||pick>=85&&pick<95) {
      const previous=dashboardLast.get(user);
      const parts=['navigation','dashboard'].includes(mode)||previous===undefined?['summary','finances','growth','capital','loan-quality']
        : Date.now()-previous>=30000?['summary','finances','loan-quality']:[];
      if(parts.length)dashboardLast.set(user,Date.now());
      kind=parts.length?'dashboard':'cached-dashboard';
      results=await Promise.all(parts.map(part=>call(`/api/dashboard/${part}`,{user,category:'dashboard'})));
    } else if(pick<25)results=[await call(`/api/members?limit=20&page=${1+index%20}&search=${index%2?'Sintetis':String(index+1).padStart(6,'0')}`,{user})];
    else if(pick<40)results=[await call(`/api/members/${f.members[index]}`,{user})];
    else if(pick<50)results=[await call(`/api/savings?limit=20&page=${1+index%20}`,{user})];
    else if(pick<60)results=[await call(`/api/savings/${f.savings[index]}/transactions?limit=20&page=1`,{user})];
    else if(pick<70)results=[await call(`/api/loans/${f.loans[index%f.loans.length]}`,{user})];
    else if(pick<80) {
      kind='write';results=[await call(`/api/savings/${f.savings[index]}/deposit`,{user,category:kind,body:{amount:1000,note:`LT8K-${label}-${randomUUID()}`}})];
    } else if(pick<85) {
      kind='write';results=[await call(`/api/loans/${f.loans[index%f.loans.length]}/pay`,{user,category:kind,body:{amount:1000,penalty:0,paidAt:new Date().toISOString().slice(0,10),note:`LT8K-${label}-${randomUUID()}`}})];
    } else {
      kind='report';results=[await call('/api/reports/financial',{user,category:kind})];
    }
    actions.push({ts:Date.now(),kind,ms:performance.now()-started,ok:results.every(x=>x.ok)});
  }
  const start=performance.now(),end=start+seconds*1000;
  process.on('SIGINT',()=>{stopping=true;});process.on('SIGTERM',()=>{stopping=true;});
  const progress=setInterval(()=>{
    const recent=rows.filter(r=>r.ts>Date.now()-20000);
    const failure=recent.length?recent.filter(r=>!r.ok).length/recent.length:0;
    if(recent.length>=30&&failure>.05)stopping=true;
    console.log(JSON.stringify({progress:label,elapsed_s:Math.round((performance.now()-start)/1000),requests:rows.length,errors:rows.filter(r=>!r.ok).length,inflight,stopping}));
  },20000);
  if(mode==='arrival') {
    const pending=new Set();let sequence=0;
    while(performance.now()<end&&!stopping){
      const due=start+sequence*1000/amount;
      await delay(Math.max(0,due-performance.now()));
      if(performance.now()>=end||stopping)break;
      if(inflight>=100)dropped++;
      else{const n=sequence;inflight++;const p=action(n%100,n).finally(()=>{inflight--;pending.delete(p);});pending.add(p);}
      sequence++;
    }
    await Promise.all(pending);
  } else await Promise.all(Array.from({length:amount},async(_,user)=>{
    await delay(user*20);
    let sequence=0;
    while(performance.now()<end&&!stopping){inflight++;try{await action(user,sequence++);}finally{inflight--;}
      await delay(1000+((user*127+sequence*113)%2000));}
  }));
  clearInterval(progress);loop.disable();agent.destroy();
  const elapsed=(performance.now()-start)/1000;
  const stats=summarize(rows),actionStats=summarize(actions.map(a=>({...a,category:a.kind})));
  const pass=rows.length>0&&stats.all.failed/rows.length<.005&&dropped===0&&!stopping&&
    Object.entries(stats).every(([key,s])=>key==='all'||s.p95<({read:1000,write:2000,dashboard:5000,report:5000,pdf:15000}[key]??1000))&&
    (!actionStats.dashboard||actionStats.dashboard.p95<5000);
  const cpu=process.cpuUsage(processStart);
  const result={label,mode,workload:'ui-cache-aware-v3-auto-refresh',amount,seconds,public_route:publicRoute,elapsed_s:elapsed,started_utc:new Date(Date.now()-elapsed*1000).toISOString(),commit:setup.commit,
    requests_per_second:rows.length/elapsed,actions_per_second:actions.length/elapsed,attempted,dropped,pass,stopped_early:stopping,
    requests:stats,actions:actionStats,errors,generator:{cpu_seconds:(cpu.user+cpu.system)/1e6,event_loop_p99_ms:loop.percentile(99)/1e6},rows,action_rows:actions};
  await writeFile(`${directory}/load-test-auth${suffix}.json`,JSON.stringify(auth),{mode:0o600});
  await writeFile(`${directory}/load-test-${label}.json`,JSON.stringify(result),{mode:0o600});
  const {rows:omit,action_rows:omit2,...summary}=result;console.log(JSON.stringify(summary,null,2));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
