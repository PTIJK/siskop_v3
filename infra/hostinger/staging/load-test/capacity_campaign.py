"""Bounded post-fix stress and target-profile runs; keep time for cleanup."""
import json
import os
from pathlib import Path
import subprocess
import time

PRIVATE=Path(os.getenv('SISKOP_LOAD_TEST_DIRECTORY','/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/private/staging'))
HERE=Path(__file__).resolve().parent
DEADLINE=float(os.getenv('SISKOP_LOAD_TEST_DEADLINE',str((PRIVATE/'load-test-session.json').stat().st_mtime+3150)))

def run(script,args,env=None):
    assert time.time()+int(args[-2] if script=='members.mjs' else args[1])+180<DEADLINE
    label=args[-1]
    with (PRIVATE/f'capacity-{label}.log').open('w') as out:
        r=subprocess.run(['node',str(HERE/script),*map(str,args)],env=os.environ|(env or {}),stdout=out,stderr=subprocess.STDOUT)
    assert r.returncode==0, f'Inspect private generator log for {label}'
    data=json.loads((PRIVATE/f'load-test-{label}.json').read_text())
    print(json.dumps({k:data[k] for k in ['label','amount','pass','requests_per_second','requests']}),flush=True)
    return data


def distributed(staff,members,seconds,label,origin=False):
    assert 1<=staff<=10 and 1<=members<=500 and time.time()+seconds+240<DEADLINE
    processes=[]
    start_at=str(int((time.time()+30)*1000))
    try:
        for n in range(1,14):
            coop=f'{n:02d}';env=os.environ|{'SISKOP_LOAD_TEST_COOP':coop,'SISKOP_LOAD_TEST_PUBLIC':'0' if origin else '1','SISKOP_MEMBER_LOAD_ORIGIN':'1' if origin else '0','SISKOP_LOAD_TEST_START_AT':start_at}
            for script,args in [('run.mjs',[staff,seconds,f'{label}-s-{coop}']),('members.mjs',['member-portal',members,seconds,f'{label}-m-{coop}'])]:
                log=(PRIVATE/f'capacity-{args[-1]}.log').open('w')
                process=subprocess.Popen(['node',str(HERE/script),*map(str,args)],env=env,stdout=log,stderr=subprocess.STDOUT)
                processes.append((process,log,args[-1]))
        for p,log,name in processes:
            assert p.wait(timeout=seconds+180)==0, f'Inspect private generator log for {name}'
            log.close()
        rows=[]
        for _,_,name in processes:
            data=json.loads((PRIVATE/f'load-test-{name}.json').read_text());rows.append({k:data[k] for k in ['label','amount','pass','requests_per_second','requests','elapsed_s']})
        result={'label':label,'public_route':not origin,'staff':staff*13,'members':members*13,'seconds':seconds,'pass':all(d['pass'] for d in rows),'runs':rows}
        (PRIVATE/f'capacity-{label}.json').write_text(json.dumps(result))
        print(json.dumps({k:v for k,v in result.items() if k!='runs'}),flush=True)
        return result
    finally:
        for p,log,_ in processes:
            if p.poll() is None:p.terminate();p.wait(timeout=30)
            log.close()

if __name__=='__main__':
    for rate in [10,20,30,40]:
        data=run('members.mjs',['member-login',rate,60,f'fixed-login-{rate}'])
        if not data['pass']:break
    for staff in [10,25,50,100]:
        data=run('run.mjs',[staff,90,f'fixed-staff-{staff}'],{'SISKOP_LOAD_TEST_PUBLIC':'0' if origin else '1','SISKOP_MEMBER_LOAD_ORIGIN':'1' if origin else '0','SISKOP_LOAD_TEST_START_AT':start_at})
        if not data['pass']:break
    for members in [250,500,1000,2000]:
        data=run('members.mjs',['member-portal',members,90,f'fixed-members-{members}'])
        if not data['pass']:break
