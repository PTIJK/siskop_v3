"""Build a shareable report without fixture passwords, cookies, or session tokens."""
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import statistics
import sys

PRIVATE=Path('/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/private/staging')
OUTPUT=Path('/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/load-test-2026-12-06.json')


def summarize_stage(data,metrics):
    start=datetime.fromisoformat(data['started_utc'].replace('Z','+00:00')).timestamp()
    samples=[r for r in metrics if start<=r['ts']<=start+data['elapsed_s'] and 'containers' in r]
    result={k:data[k] for k in ['label','mode','amount','seconds','elapsed_s','started_utc','commit','requests_per_second','actions_per_second','pass','requests','actions','errors','generator']}
    result['public_route']=data.get('public_route',False)
    result['workload']=data.get('workload','full-dashboard-navigation-v1')
    result['profile']=data.get('profile','staff')
    result['stop_reason']=data.get('stop_reason')
    for key in ['completed_journeys','completed_journeys_per_second','unique_authenticated_members']:
        if key in data:result[key]=data[key]
    if data['label']=='soak-10':result['invalid_capacity_evidence_reason']='Initial generator did not refresh expired access tokens; corrected and rerun.'
    if data['label']=='soak-10-refresh':result['invalid_capacity_evidence_reason']='Operator interrupted this run to renew the staging mail-suppression guard.'
    result['resource_samples']=len(samples)
    result['resources']={}
    for name in ['nexcoop-staging-api','nexcoop-staging-postgres']:
        cpu=[float(c['CPUPerc'].rstrip('%')) for r in samples for c in r['containers'] if c['Name']==name]
        if cpu:result['resources'][name]={'cpu_mean_percent_of_one_core':round(statistics.mean(cpu),2),'cpu_max_percent_of_one_core':max(cpu)}
    memory=[r['memory']['MemAvailable'] for r in samples if 'memory' in r]
    if memory:result['host_min_available_ram_mib']=round(min(memory)/1024**2)
    result['endpoints']={}
    for path in sorted({r['path'] for r in data['rows']}):
        rows=[r for r in data['rows'] if r['path']==path]
        values=sorted(r['ms'] for r in rows)
        result['endpoints'][path]={'requests':len(rows),'failed':sum(not r['ok'] for r in rows),'p95_ms':round(values[math.ceil(len(values)*.95)-1],1)}
    return result


def main():
    safe_label=sys.argv[1]
    safe=json.loads((PRIVATE/f'load-test-{safe_label}.json').read_text())
    assert safe['pass'] and safe['seconds']>=900 and safe['public_route']
    after=json.loads((PRIVATE/'load-test-after.json').read_text())
    before=json.loads((PRIVATE/'load-test-before.json').read_text())
    restored=json.loads((PRIVATE/'load-test-restored.json').read_text())
    assert restored['mail_config_restored']
    assert all(v==0 for k,v in after['integrity'].items() if not k.startswith('test_'))
    metrics=[json.loads(s) for s in (PRIVATE/'load-test-metrics.ndjson').read_text().splitlines() if s.strip()]
    stages=[]
    for path in PRIVATE.glob('load-test-*.json'):
        data=json.loads(path.read_text())
        if isinstance(data,dict) and {'rows','requests','label','mode'}.issubset(data):
            if before.get('captured_utc') and datetime.fromisoformat(data['started_utc'].replace('Z','+00:00'))<datetime.fromisoformat(before['captured_utc']):continue
            stages.append(summarize_stage(data,metrics))
    stages.sort(key=lambda d:d['started_utc'])
    all_writes=sum(s['requests'].get('write',{}).get('count',0)-s['requests'].get('write',{}).get('failed',0) for s in stages)
    committed=sum(after['integrity'][key]-before['integrity'][key] for key in ['test_deposits','test_loan_payments'])
    assert all_writes==committed,(all_writes,committed)
    assert after['counts']['journal_entries']-before['counts']['journal_entries']==committed
    assert after['counts']['journal_lines']-before['counts']['journal_lines']==committed*2
    result={'generated_utc':datetime.now(timezone.utc).isoformat(),'target':'Hostinger srv2242978 / staging / nextcoop.tech',
      'contabo_accessed':False,'production_accessed':False,'email_suppressed_during_test':True,'email_configuration_restored':True,
      'commit':safe['commit'],'host':{'vcpus':2,'ram_gib_approx':8,'api_cpu_limit':1,'api_ram_gib':1,'web_cpu_limit':.25,'web_ram_mib':128,'postgres_cpu_limit':1,'postgres_ram_gib':2,'application_database_connections':3},
      'dataset':before['counts'],'database_size_before_mib':round(before['database']['bytes']/1024**2,1),'database_size_after_mib':round(after['database']['bytes']/1024**2,1),
      'capacity':{'tested_member_records':8000,'sustained_active_staff_tested':safe['amount'],'sustained_seconds':safe['seconds'],
        'conservative_operating_staff_recommendation':math.floor(safe['amount']*.7),'headroom_fraction':.3,'maximum_member_count_not_measured':True},
      'slo':{'ordinary_read_p95_ms':1000,'financial_write_p95_ms':2000,'dashboard_page_p95_ms':5000,'report_p95_ms':5000,'unexpected_failure_rate_less_than':.005},
      'post_test_integrity':after['integrity'],'acknowledged_writes':all_writes,'committed_test_writes':committed,
      'container_status_after':[{k:v for k,v in c.items() if k in ['name','started','restarts','oom_killed']} for c in after['containers']],
      'database_temp_bytes_delta':after['database']['stats']['temp_bytes']-before['database']['stats']['temp_bytes'],
      'database_deadlocks_delta':after['database']['stats']['deadlocks']-before['database']['stats']['deadlocks'],
      'stages':stages,'limits':['One synthetic KSP tenant; 24 months of history; zero-interest loans and savings.',
        'HTTP/API workflows with browser cache behavior; browser rendering and asset performance were not measured.',
        'Staff sessions were prepared through existing identity/password verification services; staff login burst capacity is not included.',
        'Background backups and daily jobs were held by the staging maintenance lock; their overlapping load is not covered.',
        'The 15-minute sustained test does not replace a multi-hour soak or a multi-tenant benchmark.',
        'KTP documents, large exports, and bulk imports were not included.',
        'Member read traffic models an API action every 2–5 seconds; this is not a count of idle logged-in sessions.',
        'Initial private-tunnel tests reload the full dashboard on each navigation and are separate from the public UI-cache-aware profile.']}
    if len(sys.argv)>2:
        member=json.loads((PRIVATE/f'load-test-{sys.argv[2]}.json').read_text())
        assert member['pass'] and member['mode']=='member-portal' and member['seconds']>=600
        result['capacity']['member_portal']={'sustained_active_members_tested':member['amount'],'sustained_seconds':member['seconds'],
          'conservative_separate_workload_recommendation':math.floor(member['amount']*.7),'member_read_p95_ms':member['requests']['read']['p95']}
        login=[s for s in stages if s['mode']=='member-login' and s['pass']]
        if login:
            best=max(login,key=lambda s:s['amount'])
            result['capacity']['workspace_member_login']={'tested_offered_logins_per_second':best['amount'],'achieved_logins_per_second':best['requests_per_second'],
              'login_p95_ms':best['requests']['login']['p95'],'conservative_offered_logins_per_second':best['amount']*.7}
        result['capacity']['central_member_login']=json.loads((PRIVATE/'load-test-member-central-burst.json').read_text())
        result['capacity']['central_member_login'].pop('replay_blocked',None)
        result['capacity']['central_member_login']['replay_rejected']=json.loads((PRIVATE/'load-test-member-central-preflight.json').read_text())['replay_blocked']
        result['capacity']['central_member_login']['gateway_client_ip']='127.0.0.1'
        result['capacity']['central_member_login']['shared_ip_bucket']=True
        result['member_security_preflight']=json.loads((PRIVATE/'load-test-member-workspace-preflight.json').read_text())
        campaign=json.loads((PRIVATE/'load-test-member-campaign.json').read_text())
        passed=[m for m in campaign['mixed'] if m['staff_pass'] and m['member_pass']]
        assert passed,'No passing combined capacity proof'
        result['capacity']['combined_verified']=passed[-1]
        journey=json.loads((PRIVATE/'load-test-member-journey-5.json').read_text())
        assert journey['pass'] and journey['completed_journeys']>0
        result['capacity']['login_and_personal_history_journey']={k:journey[k] for k in ['amount','seconds','completed_journeys','completed_journeys_per_second','requests']}
        result['timing_diagnostics']=json.loads((PRIVATE/'load-test-timing-analysis.json').read_text())
        result['timing_diagnostics_note']='The timed 500-reader public sample spent p95 15 ms in the server upstream; client-side p95 was 638 ms. Connection/TLS/network overhead must be separated before calling 500 the VPS ceiling. The short private-origin 500-reader test passed; 500 has not passed a sustained public test.'
        diagnostic=json.loads((PRIVATE/'load-test-web-diagnostics.json').read_text())
        origin=json.loads((PRIVATE/'load-test-member-origin-500.json').read_text())
        origin_start=datetime.fromisoformat(origin['started_utc'].replace('Z','+00:00')).timestamp()
        origin_samples=[r for r in diagnostic['rows'] if origin_start<=r['ts']<=origin_start+origin['elapsed_s']]
        result['origin_resource_diagnostics']={'stage':'member-origin-500','sample_count':len(origin_samples),'containers':{}}
        for name in ['nexcoop-staging-web','nexcoop-staging-api','nexcoop-staging-postgres']:
            cpu=[float(c['CPUPerc'].rstrip('%')) for r in origin_samples for c in r['containers'] if c['Name']==name]
            if cpu:result['origin_resource_diagnostics']['containers'][name]={'max_cpu_percent_of_one_core':max(cpu)}
    result['observed_bottlenecks']=[
      'Central member login: all callers appear as 127.0.0.1 behind the gateways, sharing the 120-request/minute limiter; four calls per single-membership login allowed 30 handoffs before 429.',
      'Password verification: the one-CPU API reached 101.21% of one core at 20 offered workspace logins/second; p95 was 4214.8 ms versus 121.7 ms at 10/second.',
      'Staff dashboards: the one-CPU PostgreSQL container and three-connection application pool queue repeated ledger aggregations; the capital dashboard computes 12 month-end balances separately.'
    ]
    restoration=[json.loads(line) for line in (PRIVATE/'load-test-restoration-output.log').read_text().splitlines() if line.startswith('{')]
    assert any(r.get('native_staging_backup_completed') and r['health']['health_ok']==1 for r in restoration)
    result['operational_restoration']=restoration
    OUTPUT.write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({'report':str(OUTPUT),'active_staff_verified':safe['amount'],'acknowledged_writes':all_writes,'committed_test_writes':committed}))


if __name__=='__main__':main()
