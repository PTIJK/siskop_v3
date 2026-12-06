import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
const directory=process.env.SISKOP_LOAD_TEST_DIRECTORY??'/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/private/staging';
const setup=JSON.parse(await readFile(`${directory}/load-test-session.json`,'utf8'));
assert(setup.mail_blocked&&setup.edgeSecret);
const users=[];
for(let n=1;n<=13;n++){
 const f=JSON.parse(await readFile(`${directory}/load-test-session-${String(n).padStart(2,'0')}.json`,'utf8'));
 assert(f.fixture.slug===`loadtest13-${String(n).padStart(2,'0')}`);
 for(const user of f.fixture.users)users.push({...user,password:f.fixture.password,tenantId:f.fixture.tenantId,host:`${f.fixture.slug}.nextcoop.tech`});
}
assert.equal(users.length,130);
const rate=Number(process.argv[2]);assert([2,5].includes(rate));
const agent=new http.Agent({keepAlive:true,maxSockets:64});
async function post(user,path,body,index){
 assert(['/api/onboarding/local-identity','/api/onboarding/login'].includes(path));
 const payload=JSON.stringify(body);
 const r=await new Promise((resolve,reject)=>{
  const req=http.request({hostname:'127.0.0.1',port:18081,path,method:'POST',agent,headers:{Host:user.host,Origin:`https://${user.host}`,
   'X-Siskop-Edge-Key':setup.edgeSecret,'X-Siskop-Edge-Client-IP':`198.20.0.${index+1}`,
   'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}},res=>{
    const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);
    res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(Buffer.concat(chunks))}));
   });
  req.setTimeout(12000,()=>req.destroy(new Error('Staff sign-in timed out')));req.on('error',reject);req.end(payload);
 });
 assert.equal(r.status,200);assert.equal(r.data.success,true);return r.data.data;
}
const rows=[],pending=[],start=performance.now();
try{
 for(const [index,user] of users.entries()){
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,start+index*1000/rate-performance.now())));
  pending.push((async()=>{
   const began=performance.now();
   const identity=await post(user,'/api/onboarding/local-identity',{email:user.email,password:user.password},index);
   const session=await post(user,'/api/onboarding/login',{idToken:identity.idToken},index);
   assert.equal(session.next,'dashboard');assert.equal(session.session.user.tenantId,user.tenantId);
   rows.push(performance.now()-began);
  })());
 }
 await Promise.all(pending);
 rows.sort((a,b)=>a-b);
 const output={rate,public_route:false,simulated_client_ips:true,cooperatives:13,unique_staff:130,completed:rows.length,
  elapsed_s:(performance.now()-start)/1000,p95_ms:rows[Math.ceil(rows.length*.95)-1],p99_ms:rows[Math.ceil(rows.length*.99)-1]};
 output.pass=output.completed===130&&output.p95_ms<2000;
 await writeFile(`${directory}/capacity-staff-login-${rate}.json`,JSON.stringify(output),{mode:0o600});
 console.log(JSON.stringify(output));
}finally{agent.destroy();}
