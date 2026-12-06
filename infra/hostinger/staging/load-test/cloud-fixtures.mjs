import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {mkdir,writeFile,appendFile} from 'node:fs/promises';
const directory=process.env.SISKOP_LOAD_TEST_DIRECTORY;
assert(directory?.startsWith(process.env.RUNNER_TEMP+'/'));
await mkdir(directory,{mode:0o700,recursive:true});
let deadline,commit;
for(let n=1;n<=13;n++){
 const suffix=`-${String(n).padStart(2,'0')}`;
 const encoded=process.env[`NEXCOOP_LOAD_TEST_${String(n).padStart(2,'0')}`];
 assert(encoded,'Synthetic fixture secret is missing');
 const data=JSON.parse(gunzipSync(Buffer.from(encoded,'base64')));
 assert(data.setup.mail_blocked&&data.setup.fixture.slug===`loadtest13${suffix}`&&!data.setup.edgeSecret);
 assert(data.members.registeredMembers===500&&data.members.members.length===50&&data.staff.length===10);
 assert(commit===undefined||commit===data.setup.commit);commit=data.setup.commit;
 assert(data.deadline*1000-Date.now()>25*60*1000,'Mail suppression lease is too short for this run');
 assert(deadline===undefined||deadline===data.deadline);deadline=data.deadline;
 for(const [name,value] of [['session',data.setup],['auth',data.staff],['members-fixture',data.members],['members-auth',data.memberAuth]]){
  await writeFile(`${directory}/load-test-${name}${suffix}.json`,JSON.stringify(value),{mode:0o600});
 }
 if(n===1)await writeFile(`${directory}/load-test-session.json`,JSON.stringify(data.setup),{mode:0o600});
}
await appendFile(process.env.GITHUB_ENV,`SISKOP_LOAD_TEST_DEADLINE=${deadline}\n`);
console.log(JSON.stringify({syntheticCooperatives:13,registeredMembers:6500,registeredStaff:130,selectedDistinctMembers:650}));
