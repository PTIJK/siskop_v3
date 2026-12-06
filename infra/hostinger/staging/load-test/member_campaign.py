"""Bounded member login/read tests, followed by a mixed staff/member workload."""
import json
import math
import os
from pathlib import Path
import subprocess
import time

PRIVATE=Path('/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/private/staging')
HERE=Path('infra/hostinger/staging/load-test')
deadline=(PRIVATE/'load-test-session.json').stat().st_mtime+3150
summary={'member_portal_best':None,'member_soak':None,'mixed':[]}


def run(mode,amount,seconds,label):
    assert time.time()+seconds+120<deadline,'Keep cleanup time before the mail guard expires'
    result=subprocess.run(['node',str(HERE/'members.mjs'),mode,str(amount),str(seconds),label])
    assert result.returncode==0,'Member load generator failed; preserve diagnostics'
    data=json.loads((PRIVATE/f'load-test-{label}.json').read_text())
    print(json.dumps({'completed_stage':label,'pass':data['pass'],'rps':round(data['requests_per_second'],2),'p95_ms':data['requests']['all']['p95']}),flush=True)
    return data


assert json.loads((PRIVATE/'load-test-soak-10-final.json').read_text())['pass']
assert subprocess.run(['node',str(HERE/'central-members.mjs'),'burst']).returncode==0
for rate in [1,5,10,20,30]:
    data=run('member-login',rate,60,f'member-login-{rate}')
    if not data['pass']:
        time.sleep(20)
        break
best=None
for users in [50,100,250,500,1000]:
    if best and time.time()+60+120+1100>=deadline:break
    data=run('member-portal',users,60,f'member-portal-{users}')
    if not data['pass']:break
    best=users
if best is None:
    for users in [25,10,5]:
        if run('member-portal',users,60,f'member-portal-{users}')['pass']:
            best=users;break
assert best,'No passing member baseline; inspect errors'
summary['member_portal_best']=best
for attempt in range(2):
    label=f'member-soak-{best}'
    data=run('member-portal',best,600,label)
    if data['pass']:
        summary['member_soak']=label;break
    best=max(1,best//2)
assert summary['member_soak'],'Sustained member load did not meet thresholds'
members=max(1,math.floor(best*.7))
for attempt in range(2):
    assert time.time()+300<deadline,'Keep cleanup time before the mail guard expires'
    staff_label=f'mixed-staff-7-members-{members}'
    member_label=f'mixed-members-{members}-staff-7'
    staff=subprocess.Popen(['node',str(HERE/'run.mjs'),'7','180',staff_label],env={**os.environ,'SISKOP_LOAD_TEST_PUBLIC':'1'})
    member=subprocess.Popen(['node',str(HERE/'members.mjs'),'member-portal',str(members),'180',member_label])
    try:
        assert staff.wait()==0 and member.wait()==0
    finally:
        for process in [staff,member]:
            if process.poll() is None:process.terminate();process.wait(timeout=30)
    a=json.loads((PRIVATE/f'load-test-{staff_label}.json').read_text())
    b=json.loads((PRIVATE/f'load-test-{member_label}.json').read_text())
    summary['mixed'].append({'staff_label':staff_label,'member_label':member_label,'staff_pass':a['pass'],'member_pass':b['pass'],'staff':7,'members':members})
    if a['pass'] and b['pass']:break
    members=max(1,members//2)
(PRIVATE/'load-test-member-campaign.json').write_text(json.dumps(summary,indent=2))
print(json.dumps({'member_campaign_complete':summary}),flush=True)
