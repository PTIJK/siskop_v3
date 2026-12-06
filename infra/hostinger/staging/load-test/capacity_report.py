"""Publish only aggregate capacity evidence; retain credentials and raw IPs privately."""
from datetime import datetime
import json
import math
from pathlib import Path
import statistics

PRIVATE=Path('/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/private/staging')
OUTPUT=Path('/Users/onigroup-mobile/Downloads/siskop-connected/infra/hostinger/load-test-capacity-2026-12-06.json')


def quantile(values,p):
    values=sorted(values)
    return round(values[max(0,math.ceil(len(values)*p)-1)],1) if values else None


def statistics_for(rows):
    return {key:{'count':len(selected),'failed':sum(not r['ok'] for r in selected),
                 'p95_ms':quantile([r['ms'] for r in selected],.95),'p99_ms':quantile([r['ms'] for r in selected],.99)}
            for key in ['all',*sorted({r['category'] for r in rows})]
            if (selected:=[r for r in rows if key=='all' or r['category']==key])}


def resources(start,end,metrics):
    samples=[r for r in metrics if start<=r['ts']<=end and 'containers' in r]
    result={'samples':len(samples),'containers':{}}
    for name in ['nexcoop-staging-api','nexcoop-staging-postgres','nexcoop-staging-web']:
        values=[float(c['CPUPerc'].rstrip('%')) for r in samples for c in r['containers'] if c['Name']==name]
        if values:result['containers'][name]={'cpu_mean_percent_of_one_core':round(statistics.mean(values),2),'cpu_max_percent_of_one_core':max(values)}
    if samples:result['host_min_available_ram_mib']=round(min(r['memory']['MemAvailable'] for r in samples)/1024**2)
    return result


def summarize(data,metrics,timings):
    start=datetime.fromisoformat(data['started_utc'].replace('Z','+00:00')).timestamp()
    result={k:data[k] for k in ['label','amount','seconds','elapsed_s','commit','pass','public_route','requests_per_second','generator']}
    if data['label']=='fixed-members-2000-origin':
        result['invalid_capacity_evidence_reason']='The local SSH tunnel terminated with poll: Invalid argument; this run does not establish a VPS limit.'
    result['statistics']=statistics_for(data['rows'])
    result['resources']=resources(start,start+data['elapsed_s'],metrics)
    for key in ['offered','dropped','completed_journeys','completed_journeys_per_second','unique_authenticated_members']:
        if key in data:result[key]=data[key]
    if data.get('errors'):result['errors']=data['errors']
    traced=[(r,timings[r['trace']]) for r in data['rows'] if r.get('trace') in timings]
    if traced:
        upstream=[float(t['upstream_seconds'])*1000 for _,t in traced if t['upstream_seconds'] not in ['','-']]
        result['tracing']={'matched':len(traced),'upstream_p95_ms':quantile(upstream,.95),
                          'client_p95_ms':quantile([r['ms'] for r,_ in traced],.95)}
    return result


def main():
    metrics=[json.loads(line) for line in (PRIVATE/'capacity-metrics.ndjson').read_text().splitlines() if line.strip()]
    timing_rows=[json.loads(line) for line in (PRIVATE/'capacity-timing.ndjson').read_text().splitlines() if line.strip()]
    timings={r['trace']:r for r in timing_rows}
    raw=[json.loads(p.read_text()) for p in sorted(PRIVATE.glob('load-test-fixed-*.json'))]
    distributed=[]
    all_target=[]
    for p in sorted(PRIVATE.glob('capacity-target-*.json')):
        phase=json.loads(p.read_text())
        if 'runs' not in phase:continue
        runs=[json.loads((PRIVATE/f"load-test-{r['label']}.json").read_text()) for r in phase['runs']]
        all_target.extend(runs)
        start=min(datetime.fromisoformat(r['started_utc'].replace('Z','+00:00')).timestamp() for r in runs)
        end=max(datetime.fromisoformat(r['started_utc'].replace('Z','+00:00')).timestamp()+r['elapsed_s'] for r in runs)
        result={k:phase[k] for k in ['label','staff','members','seconds','pass']}
        for key in ['public_route','background_workload','invalid_steady_capacity_evidence_reason']:
            if key in phase:result[key]=phase[key]
        result['resources']=resources(start,end,metrics)
        result['profiles']={kind:statistics_for([row for r in runs if marker in r['label'] for row in r['rows']])
                            for kind,marker in [('staff','-s-'),('member','-m-')]}
        result['runs']=[summarize(r,metrics,timings) for r in runs]
        distributed.append(result)
    integrity=[]
    for suffix in ['',*[f'-{n:02d}' for n in range(1,14)]]:
        before=json.loads((PRIVATE/f'load-test-before{suffix}.json').read_text())
        after=json.loads((PRIVATE/f'load-test-after{suffix}.json').read_text())
        assert before['tenant_id']==after['tenant_id']
        matching=[r for r in (all_target if suffix else raw) if not suffix or r['label'].endswith(suffix)]
        acknowledged=sum(r['requests'].get('write',{}).get('count',0)-r['requests'].get('write',{}).get('failed',0) for r in matching)
        a,b=after['counts'],before['counts']
        committed=a['saving_transactions']-b['saving_transactions']+a['loan_payments']-b['loan_payments']
        assert acknowledged==committed,(suffix,acknowledged,committed)
        assert a['journal_entries']-b['journal_entries']==committed
        assert a['journal_lines']-b['journal_lines']==2*committed
        assert all(value==0 for key,value in after['integrity'].items() if not key.startswith('test_'))
        integrity.append({'fixture':'target-cooperative'+suffix if suffix else 'large-cooperative-8000',
                          'acknowledged_writes':acknowledged,'committed_writes':committed,'integrity':after['integrity']})
    central=[]
    for p in sorted(PRIVATE.glob('capacity-central-*.json')):
        data=json.loads(p.read_text());data.pop('results',None);central.append(data)
    output={'target':json.loads((PRIVATE/'capacity-monthly-model.json').read_text()),
            'environment':{'host':'srv2242978','provider':'Hostinger','staging_only':True,'vcpus':2,'ram_gib_approx':8,
                           'api_cpu_ceiling':2,'postgres_cpu_ceiling':2,'application_database_connections':6,'nginx_worker_connections':4096,
                           'revision':'dfc25053f6ab5bcde94a22e320341f8c0484ccc0'},
            'slo':{'unexpected_error_rate_below':0.005,'member_read_p95_ms':1000,'staff_read_p95_ms':1000,'financial_write_p95_ms':2000,'dashboard_p95_ms':5000,'report_p95_ms':5000,'login_p95_ms':2000},
            'think_time_ms':{'staff':[1000,3000],'member':[2000,5000]},
            'external_run':{'url':'https://github.com/PTIJK/siskop_v3/actions/runs/47615839428','result':'success','generator_region':'Azure Central US','secrets_deleted':True},
            'isolated_stages':[summarize(d,metrics,timings) for d in raw],
            'capacity_recommendation':{'registered_cooperatives':13,'registered_members':6500,'registered_staff':130,'validated_sustained_busy_staff':39,'validated_sustained_busy_members':260,'validated_duration_seconds':900,'reference_run':'target-cloud-soak','maximum_server_ceiling_established':False},
            'target_profile_stages':distributed,'central_handoff_stress':central,'staff_http_login':[json.loads(p.read_text()) for p in sorted(PRIVATE.glob('capacity-staff-login-*.json'))],'financial_integrity':integrity,
            'controls':json.loads((PRIVATE/'capacity-controls.json').read_text()),
            'limitations':['Synthetic data has 24 months of savings history and six loan payments per borrower, without identity-document attachments.',
                           'The 8,000-member fixture remains present while testing the additional 13 cooperatives: at least 14,500 synthetic members stored in total.',
                           'Registered accounts are different from active concurrent sessions. Login arrival rates are separate from steady API sessions.',
                           'Central multi-IP tests use the authenticated private origin with simulated client IPs; public Internet distributed load was not generated from 40 physical networks.',
                           'Maintenance backups and daily jobs are paused during the primary capacity stages; any separate maintenance stage is labeled explicitly.',
                           'Passing short ramps alone does not establish a sustained safe ceiling. The target soak is reported separately.',
                           'VPS allocation alone is not the full cost or a recommended selling price.']}
    text=json.dumps(output,indent=2)
    assert not any(value in text for value in ['edgeSecret','accessToken','refreshToken','localPasswordHash','cf_clearance'])
    OUTPUT.write_text(text+'\n')
    print(json.dumps({'report':str(OUTPUT),'isolated_stages':len(raw),'distributed_stages':len(distributed),
                      'acknowledged_and_verified_writes':sum(r['acknowledged_writes'] for r in integrity)}))


if __name__=='__main__':main()
