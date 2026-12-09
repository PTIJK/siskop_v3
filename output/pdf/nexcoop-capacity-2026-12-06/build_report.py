"""Rebuild a shareable report from recorded staging measurements; makes no network calls."""
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
import sys
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
import zipfile

ROOT = Path('/Users/onigroup-mobile/Downloads/siskop-connected')
PRIVATE = ROOT / 'infra/hostinger/private/staging'
OUT = Path(__file__).resolve().parent
JKT = ZoneInfo('Asia/Jakarta')
LABELS = ['target-cloud-base', 'target-cloud-peak', 'target-cloud-soak']
COLORS = ['#126E82', '#C66A22', '#234B82']


def epoch(s):
    return datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp()


def local(t):
    return datetime.fromtimestamp(t, JKT).strftime('%H:%M:%S')


def stats(rows):
    a = sorted(r['ms'] for r in rows)
    def q(p):
        return round(a[max(0, math.ceil(len(a)*p)-1)], 1) if a else None
    return dict(count=len(a), failed=sum(not r['ok'] for r in rows), p50=q(.5), p95=q(.95), p99=q(.99), maximum=round(max(a), 1) if a else None)


def write_csv(name, rows):
    assert rows
    with (OUT/'data'/name).open('w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)


def load_data():
    report_path = ROOT/'infra/hostinger/load-test-capacity-2026-12-06.json'
    baseline_path = ROOT/'infra/hostinger/load-test-2026-12-06.json'
    report = json.loads(report_path.read_text())
    metrics_path = PRIVATE/'capacity-metrics.ndjson'
    timing_path = PRIVATE/'capacity-timing.ndjson'
    metrics = [json.loads(s) for s in metrics_path.read_text().splitlines() if s]
    timing = {d['trace']:d for s in timing_path.read_text().splitlines() if s and (d:=json.loads(s))}
    summary, endpoint, bins, resources, paired, generators = [], [], [], [], [], []
    phases, sources = [], [report_path, baseline_path, metrics_path, timing_path]
    for label in LABELS:
        phase = next(p for p in report['target_profile_stages'] if p['label']==label)
        files = sorted(PRIVATE.glob('load-test-'+label+'-*.json'))
        assert len(files)==26
        sources.extend(files)
        runs = [json.loads(p.read_text()) for p in files]
        start = min(epoch(d['started_utc']) for d in runs)
        end = max(epoch(d['started_utc'])+d['elapsed_s'] for d in runs)
        rows = []
        for f,d in zip(files,runs):
            profile = 'member' if '-m-' in f.stem else 'staff'
            generators.append(dict(phase=label,profile=profile,cooperative=f.stem[-2:],cpu_seconds=d['generator']['cpu_seconds'],event_loop_p99_ms=d['generator']['event_loop_p99_ms'],elapsed_seconds=d['elapsed_s']))
            for r in d['rows']:
                rows.append(dict(r,profile=profile,cooperative=f.stem[-2:]))
        for profile in ['member','staff']:
            for category in ['all',*sorted({r['category'] for r in rows if r['profile']==profile})]:
                selected = [r for r in rows if r['profile']==profile and (category=='all' or r['category']==category)]
                s = stats(selected)
                reference = phase['profiles'][profile][category]
                assert s['count']==reference['count'] and s['failed']==reference['failed']
                assert s['p95']==reference['p95_ms'] and s['p99']==reference['p99_ms']
                summary.append(dict(phase=label,profile=profile,category=category,start_jkt=local(start),end_jkt=local(end),seconds_observed=round(end-start,3),**s))
            for path in sorted({r['path'] for r in rows if r['profile']==profile}):
                endpoint.append(dict(phase=label,profile=profile,path=path,**stats([r for r in rows if r['profile']==profile and r['path']==path])))
        for i in range(math.ceil((end-start)/60)):
            for profile,category in [('member','read'),('staff','read'),('staff','write'),('staff','dashboard')]:
                selected=[r for r in rows if r['profile']==profile and r['category']==category and i*60 <= r['ts']/1000-start < (i+1)*60]
                if selected:
                    bins.append(dict(phase=label,profile=profile,category=category,minute=i+1,window_start_jkt=local(start+i*60),window_seconds=round(min(60,end-start-i*60),3),**stats(selected)))
        for m in metrics:
            if not start<=m['ts']<=end or 'containers' not in m:continue
            containers={c['Name'].removeprefix('nexcoop-staging-'):c for c in m['containers']}
            def cpu(n):return float(containers[n]['CPUPerc'].rstrip('%'))/2 if n in containers else None
            def mem(n):
                v=containers[n]['MemUsage'].split(' / ')[0]
                x=re.fullmatch(r'([0-9.]+)([KMGT]?i?B)',v)
                assert x,v
                factor={'B':1,'kB':1e3,'KB':1e3,'MB':1e6,'GB':1e9,'KiB':1024,'MiB':1024**2,'GiB':1024**3}[x[2]]
                return round(float(x[1])*factor/1024**2,2)
            pg=m.get('database',[])
            resources.append(dict(phase=label,utc=datetime.fromtimestamp(m['ts'],timezone.utc).isoformat(),jkt=local(m['ts']),epoch=m['ts'],
                api_cpu_host_pct=cpu('api'),postgres_cpu_host_pct=cpu('postgres'),web_cpu_host_pct=cpu('web'),
                api_memory_mib=mem('api'),postgres_memory_mib=mem('postgres'),web_memory_mib=mem('web'),
                host_available_ram_mib=round(m['memory']['MemAvailable']/1024**2,2),
                runtime_connections=sum(p['n'] for p in pg),runtime_active=sum(p['n'] for p in pg if p['state']=='active'),
                runtime_active_waiting=sum(p['n'] for p in pg if p['state']=='active' and p['wait_event_type']),
                runtime_lock_waiting=sum(p['n'] for p in pg if p['wait_event_type']=='Lock')))
        for r in rows:
            t=timing.get(r.get('trace'))
            if t and t['upstream_seconds'] not in ['','-']:
                paired.append(dict(phase=label,profile=r['profile'],cooperative=r['cooperative'],jkt=local(r['ts']/1000),client_ms=r['ms'],upstream_ms=float(t['upstream_seconds'])*1000))
        phases.append(dict(label=label,staff=phase['staff'],members=phase['members'],planned_seconds=phase['seconds'],observed_seconds=round(end-start,3),start=start,end=end,start_jkt=local(start),end_jkt=local(end),
            count=len(rows),failed=sum(not r['ok'] for r in rows),rps=round(len(rows)/(end-start),2),passed=phase['pass'],rows=rows))
    write_csv('generator_metrics.csv',generators)
    write_csv('phase_summary.csv',summary)
    write_csv('endpoint_summary.csv',endpoint)
    write_csv('latency_60s.csv',bins)
    write_csv('resources_5s.csv',resources)
    write_csv('paired_client_upstream.csv',paired)
    with gzip.open(OUT/'data/requests.csv.gz','wt',newline='') as f:
        fields=['phase','profile','cooperative','completed_utc','completed_jkt','category','path','latency_ms','status','ok','bytes']
        w=csv.DictWriter(f,fieldnames=fields);w.writeheader()
        for p in phases:
            for r in p['rows']:
                assert not re.search(r'c[a-z0-9]{24}',r['path'])
                w.writerow(dict(phase=p['label'],profile=r['profile'],cooperative=r['cooperative'],completed_utc=datetime.fromtimestamp(r['ts']/1000,timezone.utc).isoformat(),completed_jkt=local(r['ts']/1000),category=r['category'],path=r['path'],latency_ms=round(r['ms'],4),status=r['status'],ok=r['ok'],bytes=r['bytes']))
    resource_summary=[]
    for p in phases:
        rs=[r for r in resources if r['phase']==p['label']]
        resource_summary.append(dict(phase=p['label'],samples=len(rs),**{k:round(max(r[k] for r in rs),2) for k in ['api_memory_mib','postgres_memory_mib','web_memory_mib','runtime_connections','runtime_active','runtime_active_waiting','runtime_lock_waiting']}))
    inventory=[]
    for p in report['target_profile_stages']:
        count=sum(p['profiles'][k]['all']['count'] for k in ['member','staff'])
        failed=sum(p['profiles'][k]['all']['failed'] for k in ['member','staff'])
        validity='external primary' if '-cloud-' in p['label'] else 'local public diagnostic'
        note=p.get('invalid_steady_capacity_evidence_reason') or p.get('background_workload') or ''
        if note:validity='excluded from capacity ceiling'
        inventory.append(dict(label=p['label'],staff=p['staff'],members=p['members'],planned_seconds=p['seconds'],requests=count,failed=failed,passed=p['pass'],classification=validity,note=note))
    for p in report['isolated_stages']:
        s=p['statistics']['all']
        inventory.append(dict(label=p['label'],staff=p['amount'] if 'staff' in p['label'] else '',members=p['amount'] if 'members' in p['label'] else '',planned_seconds=p['seconds'],requests=s['count'],failed=s['failed'],passed=p['pass'],classification='excluded: tunnel failure' if p.get('invalid_capacity_evidence_reason') else 'local public isolated workload',note=p.get('invalid_capacity_evidence_reason','')))
    write_csv('all_stages.csv',inventory)
    manifest={'date':'2026-12-06','runner_region_evidence':{'job_id':145975636391,'cloud':'Azure','region':'centralus','os':'Ubuntu 26.04.1'},'sources':[{'filename':p.name,'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'bytes':p.stat().st_size} for p in sources]}
    (OUT/'data/source_manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
    clean_phases=[{k:v for k,v in p.items() if k!='rows'} for p in phases]
    result=dict(phases=clean_phases,summary=summary,endpoints=endpoint,bins=bins,resources=resources,resource_summary=resource_summary,inventory=inventory,report=report)
    (OUT/'data/analysis.json').write_text(json.dumps(result,indent=2)+'\n')
    (OUT/'data/methodology.txt').write_text('Recorded staging results, not a new test. All times are 6 December 2026, Asia/Jakarta (UTC+07).\nPercentiles use nearest rank over individual requests, never averaged per-tenant percentiles. Failed requests remain in latency distributions.\nTime buckets are non-overlapping 60-second completion-time windows. The last bucket may be partial; use window_seconds and sample counts.\nCPU is Docker CPU percent divided by two to express share of the whole two-vCPU host. It is sampled container CPU, not total host utilization.\nrequests.csv.gz contains only normalized paths and synthetic cooperative numbers; no tokens, cookies, request bodies, response bodies, IPs, or trace IDs.\nPublic generator: GitHub Actions on Azure centralus. VPS physical location was not recorded and is not inferred from Cloudflare edge geography.\nPrimary run: https://github.com/PTIJK/siskop_v3/actions/runs/47615839428\n')
    assert sum(p['count'] for p in phases)==114170
    assert sum(p['failed'] for p in phases)==0
    assert sum(x['committed_writes'] for x in report['financial_integrity'])==5228
    assert all(x['runtime_lock_waiting']==0 for x in resources), 'Report sampled lock waits if observed'
    return result,phases,paired


def charts():
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from matplotlib.ticker import MaxNLocator
    d,phases,paired=load_data()
    plt.rcParams.update({'font.family':'DejaVu Sans','font.size':10,'axes.spines.top':False,'axes.spines.right':False,'axes.labelcolor':'#263447','text.color':'#182B44','axes.titlesize':12,'grid.alpha':.2,'figure.facecolor':'white','savefig.facecolor':'white'})
    def save(fig,name):
        fig.savefig(OUT/'charts'/(name+'.png'),dpi=190,bbox_inches='tight')
        fig.savefig(OUT/'charts'/(name+'.svg'),bbox_inches='tight');plt.close(fig)
    def get(label,profile,cat):return next(r for r in d['summary'] if r['phase']==label and r['profile']==profile and r['category']==cat)
    fig,axes=plt.subplots(1,3,figsize=(10,3.6),sharey=True,layout='constrained')
    for ax,(profile,cat,title) in zip(axes,[('member','read','Member reads'),('staff','read','Staff reads'),('staff','write','Financial writes')]):
        for j,key in enumerate(['p95','p99']):
            vals=[get(l,profile,cat)[key] for l in LABELS]
            bars=ax.bar([i+(j-.5)*.34 for i in range(3)],vals,.32,color=['#126E82','#234B82'][j],label=key.upper())
            ax.bar_label(bars,fmt='%.0f',fontsize=8,padding=2)
        ax.axhline(2000 if cat=='write' else 1000,color='#B34A43',ls='--',lw=1,label='P95 limit')
        ax.set(xticks=range(3),xticklabels=['Base\n39 + 325','Stress\n65 + 650','15-min\n39 + 260'],title=title,xlabel='Staff + members');ax.grid(axis='y')
    axes[0].set_ylabel('End-to-end latency (ms)');axes[1].legend(loc='upper left',fontsize=8);fig.suptitle('Public external route: P95 passes at base and 15-minute load; peak exceeds read targets',fontsize=11)
    save(fig,'01_phase_latency')
    p=phases[2];fig,axes=plt.subplots(2,2,figsize=(10,6.1),layout='constrained')
    for ax,(profile,cat,title) in zip(axes.flat,[('member','read','Member reads'),('staff','read','Staff reads'),('staff','write','Financial writes'),('staff','dashboard','Dashboard requests')]):
        bs=[r for r in d['bins'] if r['phase']==p['label'] and r['profile']==profile and r['category']==cat and r['window_seconds']>=30]
        for key,color in [('p95','#126E82'),('p99','#234B82')]:ax.plot([r['minute']-.5 for r in bs],[r[key] for r in bs],marker='o',ms=3,label=key.upper(),color=color)
        ax.axhline({'read':1000,'write':2000,'dashboard':5000}[cat],color='#B34A43',ls='--',lw=1,label='P95 limit')
        ax.set(title=title,xlabel='Elapsed minutes',ylabel='Latency (ms)',xlim=(0,15));ax.grid();ax.legend(fontsize=8)
    fig.suptitle('39 staff + 260 members: per-minute latency (not cumulative)',fontsize=12)
    save(fig,'02_soak_timeseries')
    start=phases[0]['start'];fig,axes=plt.subplots(3,1,figsize=(10,6.9),sharex=True,layout='constrained')
    for p,c in zip(phases,COLORS):
        rs=[r for r in d['resources'] if r['phase']==p['label']];xs=[(r['epoch']-start)/60 for r in rs]
        for key,color,label in [('api_cpu_host_pct','#234B82','API'),('postgres_cpu_host_pct','#126E82','PostgreSQL'),('web_cpu_host_pct','#C66A22','Web proxy')]:axes[0].plot(xs,[r[key] for r in rs],color=color,label=label if p==phases[0] else None,lw=1.2)
        axes[1].plot(xs,[r['host_available_ram_mib']/1024 for r in rs],color='#126E82')
        axes[2].plot(xs,[r['runtime_active'] for r in rs],color='#234B82',label='Active' if p==phases[0] else None)
        axes[2].plot(xs,[r['runtime_active_waiting'] for r in rs],color='#C66A22',ls=':',label='Active with wait event' if p==phases[0] else None)
        for ax in axes:
            ax.axvspan((p['start']-start)/60,(p['end']-start)/60,color=c,alpha=.055)
        axes[0].text((p['start']-start)/60,.98,p['label'].replace('target-cloud-','').upper(),transform=axes[0].get_xaxis_transform(),va='top',fontsize=8)
    axes[0].set(ylabel='% of 2-vCPU host',ylim=(0,100));axes[0].legend(ncol=3,loc='upper right',fontsize=8)
    axes[1].set(ylabel='Available RAM (GiB)',ylim=(0,8))
    axes[2].set(ylabel='Runtime DB sessions',xlabel='Minutes since '+local(start)+' WIB');axes[2].yaxis.set_major_locator(MaxNLocator(integer=True));axes[2].legend(fontsize=8)
    for ax in axes:ax.grid()
    fig.suptitle('External campaign resource samples (~5 seconds); gaps are not interpolated',fontsize=12)
    save(fig,'03_resource_timeseries')
    login=[json.loads((PRIVATE/f'load-test-fixed-login-{n}.json').read_text()) for n in [10,20,30,40]]
    fig,axes=plt.subplots(1,2,figsize=(10,3.5),layout='constrained')
    for key,color in [('p95','#126E82'),('p99','#234B82')]:axes[0].plot([r['amount'] for r in login],[r['requests']['login'][key] for r in login],'-o',label=key.upper(),color=color)
    axes[0].axhline(2000,color='#B34A43',ls='--',label='P95 limit');axes[0].set(xlabel='Offered logins / second',ylabel='Latency (ms)',title='Direct workspace login');axes[0].legend(fontsize=8)
    axes[1].plot([10,20,30,40],[r['requests']['login']['count']/r['elapsed_s'] for r in login],'-o',color='#126E82',label='Completed / elapsed')
    axes[1].plot([10,20,30,40],[10,20,30,40],'--',color='#64748B',label='Offered rate')
    axes[1].annotate('162 offers dropped at 40/s',xy=(40,34.26),xytext=(15,33),fontsize=9,arrowprops={'arrowstyle':'->','color':'#B34A43'})
    axes[1].set(xlabel='Offered logins / second',ylabel='Logins / second',title='Throughput includes final request drain');axes[1].legend(fontsize=8,loc='upper left')
    for ax in axes:ax.grid()
    save(fig,'04_login_stress')
    fig,axes=plt.subplots(1,2,figsize=(10,3.8),layout='constrained')
    for ax,kind,amounts in [(axes[0],'staff',[10,25,50]),(axes[1],'members',[250,500,1000,2000])]:
        runs=[json.loads((PRIVATE/f'load-test-fixed-{kind}-{n}.json').read_text()) for n in amounts]
        for key,color in [('p95','#126E82'),('p99','#234B82')]:ax.plot(amounts,[r['requests']['read'][key] for r in runs],'-o',label=key.upper(),color=color)
        ax.axhline(1000,color='#B34A43',ls='--');ax.set(xlabel='Concurrent '+kind,ylabel='Read latency (ms)',title='Isolated '+kind+' workload',yscale='log');ax.grid();ax.legend(fontsize=8)
    axes[1].text(.03,.95,'2,000: early stop + failures\nIncludes pre-fix Nginx limit',transform=axes[1].transAxes,va='top',fontsize=8)
    save(fig,'05_isolated_stress')
    fig,axes=plt.subplots(1,2,figsize=(10,3.8),layout='constrained')
    for ax,label in zip(axes,[LABELS[1],LABELS[2]]):
        a=[r for r in paired if r['phase']==label and r['cooperative']=='01']
        assert a
        ax.scatter([r['upstream_ms'] for r in a],[r['client_ms'] for r in a],s=5,alpha=.25,color='#126E82',rasterized=True)
        upper=max(max(r['client_ms'],r['upstream_ms']) for r in a)*1.05;ax.plot([0,upper],[0,upper],'--',color='#64748B',lw=1)
        ax.set(xlabel='Nginx upstream duration (ms)',ylabel='Client end-to-end (ms)',title=('Peak' if label==LABELS[1] else '15-minute load')+f' | member coop 01 | n={len(a):,}')
        ax.grid()
    save(fig,'06_server_client')
    fig,axes=plt.subplots(2,1,figsize=(10,4.6),sharex=True,layout='constrained')
    throughput=[]
    for phase in phases:
        for profile,color in [('member','#126E82'),('staff','#234B82')]:
            selected=[r for r in phase['rows'] if r['profile']==profile]
            samples=[]
            for i in range(math.ceil((phase['end']-phase['start'])/30)):
                duration=min(30,phase['end']-phase['start']-i*30)
                if duration<15:continue
                rows=[r for r in selected if i*30<=r['ts']/1000-phase['start']<(i+1)*30]
                value=dict(phase=phase['label'],profile=profile,midpoint_minutes=(phase['start']-start+i*30+duration/2)/60,window_seconds=duration,requests=len(rows),failed=sum(not r['ok'] for r in rows),rps=len(rows)/duration)
                samples.append(value);throughput.append(value)
            axes[0].plot([x['midpoint_minutes'] for x in samples],[x['rps'] for x in samples],color=color,label=profile.title() if phase==phases[0] else None)
        for ax in axes:ax.axvspan((phase['start']-start)/60,(phase['end']-start)/60,color=COLORS[phases.index(phase)],alpha=.06)
        axes[1].plot([(phase['start']-start)/60,(phase['end']-start)/60],[phase['members']]*2,color='#126E82',label='Member VUs' if phase==phases[0] else None)
        axes[1].plot([(phase['start']-start)/60,(phase['end']-start)/60],[phase['staff']]*2,color='#234B82',label='Staff VUs' if phase==phases[0] else None)
    write_csv('throughput_30s.csv',throughput)
    axes[0].set(ylabel='Completed requests / sec',title='Achieved throughput, non-overlapping 30-second windows')
    axes[1].set(ylabel='Configured active users',xlabel='Minutes since '+local(start)+' WIB')
    for ax in axes:ax.grid();ax.legend(fontsize=8,loc='upper right')
    save(fig,'07_throughput')
    return d


def pdf():
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, Image, PageBreak
    from reportlab.lib import colors
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.pagesizes import A4
    from xml.sax.saxutils import escape
    from PIL import Image as PILImage
    d=json.loads((OUT/'data/analysis.json').read_text());r=d['report'];W=A4[0]-80
    styles=getSampleStyleSheet()
    styles.add(ParagraphStyle(name='TitleX',fontName='Helvetica-Bold',fontSize=27,leading=31,textColor=colors.HexColor('#183B66'),spaceAfter=14))
    styles.add(ParagraphStyle(name='SubX',fontName='Helvetica-Bold',fontSize=15,leading=19,textColor=colors.HexColor('#126E82'),spaceAfter=10))
    styles.add(ParagraphStyle(name='BodyX',fontName='Helvetica',fontSize=10,leading=14,spaceAfter=9))
    styles.add(ParagraphStyle(name='SmallX',fontName='Helvetica',fontSize=8,leading=10.5,spaceAfter=6))
    styles.add(ParagraphStyle(name='CellX',fontName='Helvetica',fontSize=8,leading=10))
    flow=[]
    def p(s,style='BodyX'):return Paragraph(s,styles[style])
    def add(s,style='BodyX'):flow.append(p(s,style))
    def title(n,s):add(f'{n:02d} / {s}','TitleX')
    def chart(name,max_h=330):
        path=OUT/'charts'/(name+'.png');im=PILImage.open(path);h=W*im.height/im.width
        scale=min(1,max_h/h);flow.append(Image(str(path),width=W*scale,height=h*scale));flow.append(Spacer(1,8))
    def table(headers,rows,widths=None):
        cells=[[p(escape(str(v)),'CellX') for v in headers]]+[[p(escape(str(v)),'CellX') for v in row] for row in rows]
        t=Table(cells,colWidths=widths,repeatRows=1,hAlign='LEFT')
        t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor('#E8EFF6')),('VALIGN',(0,0),(-1,-1),'TOP'),('BOTTOMPADDING',(0,0),(-1,-1),6),('TOPPADDING',(0,0),(-1,-1),6),('LINEBELOW',(0,0),(-1,0),.7,colors.HexColor('#183B66')),('LINEBELOW',(0,1),(-1,-1),.25,colors.HexColor('#D5DCE4'))]))
        flow.append(t);flow.append(Spacer(1,10))
    def page():flow.append(PageBreak())
    def s(label,profile,cat):return next(x for x in d['summary'] if x['phase']==label and x['profile']==profile and x['category']==cat)
    def fmt(v):return f'{v:,.1f}' if isinstance(v,float) else f'{v:,}' if isinstance(v,int) else str(v)

    title(1,'NexCoop capacity report')
    add('Hostinger staging | 6 December 2026 | All chart times WIB / UTC+07','SubX')
    add('<b>This campaign included load testing and stress testing.</b> The strongest sustained evidence is a 15-minute mixed-workload test at <b>39 active staff + 260 active members</b>, across 13 synthetic cooperatives. It completed <b>77,962 requests with zero unexpected failures</b>. This is a measured operating point, not a certified maximum or annual availability guarantee.')
    table(['External public phase','Busy staff / members','Requests / failures','Read p95: member / staff'],[[x['label'].replace('target-cloud-',''),f"{x['staff']} / {x['members']}",f"{x['count']:,} / {x['failed']}",f"{s(x['label'],'member','read')['p95']:.1f} / {s(x['label'],'staff','read')['p95']:.1f} ms"] for x in d['phases']],[105,100,105,W-310])
    chart('01_phase_latency',240)
    add('The 65-staff / 650-member stress step returned successful responses, but exceeded the 1-second p95 read target. Member p99 reached <b>3,424.8 ms</b>. A passing HTTP response is therefore not the same as acceptable responsiveness.','SmallX')
    add('<b>Important time-window exception:</b> the fourth minute of the passing load had staff-read p95 1,485.8 ms and p99 2,413.0 ms across 631 requests, with zero failures. Aggregate acceptance is not a guarantee that every minute meets the latency target.','SmallX')
    add('Target commercial population: <b>13 cooperatives x 500 registered members + 10 staff</b> = 6,500 registered members and 130 registered staff. Registered population and concurrently active sessions are separate dimensions.','SmallX')
    page()

    title(2,'Where and what was tested')
    table(['Component','Recorded configuration'],[
        ['System under test','Hostinger VPS srv2242978; staging only; origin IPv4 76.13.193.164. Physical VPS datacenter location was not recorded/verified.'],
        ['Public URLs','https://nextcoop.tech and https://loadtest13-01.nextcoop.tech through loadtest13-13.nextcoop.tech; separate loadtest8k workspace for isolated tests.'],
        ['Primary external generator','GitHub-hosted runner, Azure centralus (Central US), Ubuntu 26.04.1, Node.js 22. Runner location confirmed in job provisioning logs.'],
        ['Local diagnostic generator','Operator Mac. Geographic location not recorded. Private diagnostics used an SSH tunnel over Tailscale; these bypassed Cloudflare/public routing.'],
        ['Host resources','2 shared vCPUs, approximately 8 GiB RAM and 96 GiB root filesystem. API cap 2 CPUs / 1 GiB; PostgreSQL 2 CPUs / 2 GiB; web proxy 0.25 CPU / 128 MiB. CPU caps share the same two host CPUs.'],
        ['Database / ingress','Application pool 6, PostgreSQL max_connections 40; private internal Docker network, no published database port; native Nginx worker_connections 4096 after correction.'],
        ['Identity','Native staging-local staff identity; normal member password verification. Production Firebase identity-provider throughput was not measured.']],[115,W-115])
    add('<b>Primary request path:</b> Azure Central US generator -&gt; public HTTPS / Cloudflare -&gt; Hostinger Nginx -&gt; staging web gateway -&gt; API / Prisma -&gt; private PostgreSQL. Latency includes this complete client-to-response path, not only SQL execution. Cloudflare edge geography does not prove the VPS physical location.')
    table(['Synthetic fixture','Members','Staff','Savings','Loans'],[['Target: 13 x 500 / 10','6,500','130','13,000','1,300'],['Separate large cooperative','8,000','100','16,000','1,600'],['Stored across both fixture sets','14,500','230','29,000','2,900']],[W-260,65,65,65,65])
    add('Each fixture contains 24 months of savings history and six loan repayments per borrower; 20% of members have loans. The 13 target fixtures begin with 162,500 saving transactions, 7,800 repayments, 171,600 journals and 343,200 journal lines. All data and identities are synthetic. No identity-document photos were seeded. The extra large fixture remains stored but is not included in the 13-cooperative concurrency totals.','SmallX')
    page()

    title(3,'Method and acceptance criteria')
    table(['Type','What ran','What it establishes'],[
        ['Load test','39 staff + 325 members for 120 seconds; 39 staff + 260 members for 900 seconds.','Expected mixed traffic and short sustained behavior at the target distribution.'],
        ['Stress test','65 staff + 650 members for 120 seconds; isolated staff 10/25/50, member 250/500/1,000/2,000 and login 10/20/30/40 per second.','Observed responsiveness degradation, generator admission drops and failure cases. Not a proven absolute VPS ceiling.'],
        ['Short endurance','15-minute mixed test, including real session refreshes.','Short stability only; not a multi-hour soak, leak test, disaster-recovery drill or uptime SLA.'],
        ['Functional / integrity','Ownership rejection, central handoff, all 130 staff sign-ins, financial reconciliation.','Correctness for exercised paths; not broad penetration testing or every browser journey.']],[80,225,W-305])
    add('<b>Workload model.</b> Staff: closed-loop virtual users with 1-3 seconds think time; member portal: closed-loop with 2-5 seconds think time. One user waits for a response before the next action. Therefore active users are not simultaneous in-flight requests, and slow responses reduce offered throughput. Dashboard actions can fan out into several API requests and honor a 30-second client-cache approximation. This was a Node.js API workload, not Playwright, browser rendering, or a frontend Web Vitals benchmark.')
    add('Staff action mix: 25% member search/list, 15% member detail, 10% savings list, 10% savings history, 10% loan detail, 10% savings deposit, 5% loan repayment, 10% dashboard and 5% financial report. These are action weights, not request percentages. Members cycle through dashboard, savings accounts/transactions/statements, loans/payment history and their own profile. Financial reports here are JSON, not PDF exports.')
    table(['Measured condition','Passing threshold'],[['Unexpected failure rate','Strictly below 0.5%; all primary external phases observed 0 failures.'],['Member/staff reads','p95 below 1,000 ms'],['Financial writes / workspace login','p95 below 2,000 ms'],['Dashboard / JSON reports','p95 below 5,000 ms'],['Generator health','No dropped offers or early safety stop. Individual profiles must pass.']],[190,W-190])
    add('<b>Percentiles.</b> p95 is the latency at or below which 95% of recorded requests complete; p99 covers 99%. Nearest-rank percentiles are recomputed from pooled individual requests, not averages of 13 tenant percentiles. Failed requests remain in latency samples. p99 was recorded for analysis but was not a configured pass/fail threshold. These measurements cannot establish a p99 &lt; 1 second SLA.','SmallX')
    page()

    title(4,'P95 and P99 by workload')
    add('All values below are milliseconds. Counts include only the indicated request category, not user actions. Auth during the 15-minute phase means session refresh, not a new password login. Low-count tails, particularly 39 staff refreshes, have limited statistical resolution.','SmallX')
    rows=[]
    for label in LABELS:
        for profile,cat in [('member','read'),('staff','read'),('staff','write'),('staff','dashboard'),('staff','report'),('member','auth'),('staff','auth')]:
            try:v=s(label,profile,cat)
            except StopIteration:continue
            rows.append([label.replace('target-cloud-',''),profile+' '+cat,fmt(v['count']),fmt(v['failed']),fmt(v['p50']),fmt(v['p95']),fmt(v['p99'])])
    table(['Phase','Workload','N','Fail','p50','p95','p99'],rows,[46,112,51,30,54,58,W-351])
    add('The 15-minute phase passes the p95 targets even though staff-read p99 is <b>1,130.4 ms</b> and dashboard p99 is <b>1,467.1 ms</b>. The peak step has zero HTTP/business failures, but both member and staff p95 reads exceed the 1-second target.','SmallX')
    add('Timing windows and achieved request rates','SubX')
    table(['Phase','WIB measurement window','Configured / observed','Achieved API req/s'],[[p['label'].replace('target-cloud-',''),p['start_jkt']+' - '+p['end_jkt'],f"{p['planned_seconds']} / {p['observed_seconds']:.1f} sec",fmt(p['rps'])] for p in d['phases']],[55,166,148,W-369])
    add('Observed duration includes the final response drain and scheduling/think-time tail. Warmup logins run before the shared measurement barrier; they are not counted in these API-phase tables.','SmallX')
    page()

    title(5,'Latency during the 15-minute run')
    chart('02_soak_timeseries',400)
    add('Each point is a separate, non-overlapping 60-second completion-time window. Solid teal is p95; navy is p99; dashed red is the configured <b>p95</b> threshold. The final partial bucket is excluded from this chart when shorter than 30 seconds, but all requests remain in overall percentiles and CSVs.')
    add('<b>Observed spike:</b> 13:10:20-13:11:20 WIB (minute 4) recorded 631 staff reads, zero failures, p95 1,485.8 ms and p99 2,413.0 ms. This was the only one of 15 full staff-read minute windows above the 1-second p95 line. The exact cause is not established by these samples.')
    add('Inspect the tails rather than only the aggregate: a short spike can be hidden by a 15-minute percentile. Per-minute p99 on low-volume categories is noisy; use the exported bucket count before drawing conclusions. The CSV bundle includes per-minute sample counts, failures, p50/p95/p99/max and individual primary request latencies.')
    add('This run includes 260 successful member refreshes and 39 staff refreshes. The synchronized start removes the earlier warmup overlap that invalidated one local baseline. There was no background backup or daily job during primary load, and application email was suppressed.','SmallX')
    page()

    title(6,'CPU, memory and database activity')
    chart('03_resource_timeseries',390)
    resource_rows=[]
    for i,phase in enumerate(d['phases']):
        measured=next(x for x in r['target_profile_stages'] if x['label']==phase['label'])['resources']['containers']
        cpu_cells=[]
        for container in ['api','postgres']:
            c=measured['nexcoop-staging-'+container]
            cpu_cells.append(f"{c['cpu_mean_percent_of_one_core']/2:.1f}% / {c['cpu_max_percent_of_one_core']/2:.1f}%")
        available=min(x['host_available_ram_mib'] for x in d['resources'] if x['phase']==phase['label'])/1024
        rs=d['resource_summary'][i]
        resource_rows.append([phase['label'].replace('target-cloud-',''),*cpu_cells,f'{available:.2f} GiB',f"{rs['runtime_active']} / {rs['runtime_active_waiting']}"])
    table(['Phase','API mean / max','PG mean / max','Min available RAM','DB active / waiting max'],resource_rows,[47,112,108,104,W-371])
    add('CPU is sampled Docker CPU divided by two: 100% means both host vCPUs. Each container cap can share the same physical cores. This is not total host CPU telemetry. Gaps separate phases; lines do not interpolate through warmup intervals. Database samples include only runtime-role connections. Five-second samples can miss brief waits; zero sampled lock waits does not prove zero contention.','SmallX')
    add('The maximum per-process generator event-loop p99 was 21.2 ms in all three external phases. Per-process CPU/event-loop summaries are exported in generator_metrics.csv. Generator host CPU/RAM and exact runner hardware were not recorded. These summaries alone do not rule out every generator limitation.','SmallX')
    add('Available RAM stayed above approximately 6.19 GiB during the peak phase. Memory exhaustion was not observed. Lower average CPU does not rule out Node event-loop, query, connection-pool or short queue bottlenecks; this instrumentation is not sufficient to assign an exact percentage of delay to each.','SmallX')
    page()

    title(7,'Login and isolated stress tests')
    chart('04_login_stress',210)
    table(['Workspace login offer','Completed / dropped','p95 / p99 (ms)','Result'],[[str(n)+'/sec',f"{(x:=json.loads((PRIVATE/f'load-test-fixed-login-{n}.json').read_text()))['requests']['login']['count']:,} / {x['dropped']}",f"{x['requests']['login']['p95']:.1f} / {x['requests']['login']['p99']:.1f}",'PASS' if x['pass'] else 'FAIL'] for n in [10,20,30,40]],[115,145,145,W-405])
    add('These are local-Mac-generated public workspace login tests, offered for 60 seconds. At 40/sec, the generator dropped 162 offers due to its in-flight cap; completed requests had no HTTP failures but p95 exceeded 5.8 seconds. It is not a valid 40/sec throughput claim. Bcrypt strength was preserved. A separate 10-journey/sec test completed 900 login + owned-history journeys / 4,689 requests in 90 seconds, with no failures.','SmallX')
    chart('05_isolated_stress',210)
    add('These local/public isolated ramps are <b>not simultaneous mixed workloads</b>. Member-only 1,000 sessions passed a 90-second test; it does not mean 1,000 members plus staff are sustained-safe. The 2,000-session run hit failures and the original Nginx connection limit; a post-fix repeat still failed and stopped early. An SSH-tunnel 2,000-session diagnostic failed at the generator and is excluded from VPS-ceiling conclusions.','SmallX')
    page()

    title(8,'Where the delay came from')
    chart('06_server_client',250)
    add('Each dot joins the same traced member request from synthetic cooperative 01: client end-to-end duration versus native Nginx upstream duration. This is a representative subset, not every tenant. The diagonal means the two durations are equal. Separate percentiles must not be subtracted and presented as an exact latency breakdown.')
    for label in LABELS[1:]:
        run=next(v for phase in r['target_profile_stages'] if phase['label']==label for v in phase['runs'] if v['label'].endswith('-m-01'))
        t=run.get('tracing',{})
        add(f"<b>{label.replace('target-cloud-','').title()} / member coop 01:</b> {t.get('matched',0):,} matched requests; upstream p95 {t.get('upstream_p95_ms')} ms; corresponding client p95 {t.get('client_p95_ms')} ms.",'SmallX')
    table(['Finding','Evidence and interpretation'],[
        ['Authentication/IP isolation','Authenticated client-IP forwarding fixed shared-IP rate-limit collisions without disabling rate limits. Central handoff passed 600 flows at 10/sec and 1,200 at 20/sec via the private origin with simulated source IPs. This is not 20/sec from real public networks.'],
        ['CPU / DB pool','API and PostgreSQL ceilings increased from one CPU to two each; application pool 3 to 6. Local public login 20/sec p95 improved from 4,214.8 to 179.9 ms. This comparison is a different run, not a randomized A/B trial.'],
        ['Capital query','Twelve independent ledger scans replaced by a grouped calculation. At 25 local public staff, capital endpoint p95 improved from 6,548.3 to about 1,533 ms; different-time runs, same large fixture.'],
        ['Proxy connections','Nginx worker_connections increased 768 to 4096 after exhaustion errors. Post-fix 2,000-session failures remain mixed client/path/server evidence; no exact VPS ceiling was established.'],
        ['Next bottleneck','External peak read p95 fails, and representative upstream p95 is ~1.6 sec: real server-side delay is present. Need request/SQL/event-loop spans to separate API queues from DB/pool waits.']],[113,W-113])
    page()

    title(9,'Correctness and monthly cost')
    add('<b>Financial integrity:</b> 5,228 API-acknowledged test writes matched 5,228 committed savings deposits / loan repayments across all test phases, not just the external soak. They created exactly 5,228 journals and 10,456 journal lines. Reconciliation ran after generators stopped and before maintenance resumed.')
    table(['Check','Observed'],[['Savings / loan / installment balance mismatches','0'],['Unbalanced or missing journal lines / unposted journals','0'],['Duplicate journal sources / duplicate test-write notes','0'],['Transactions without exactly one journal / cross-tenant saving rows','0'],['All staff HTTP sign-ins','130 distinct accounts across 13 cooperatives; 2/sec private-origin test, p95 272.3 ms; p99 290.0 ms.']],[350,W-350])
    add('VPS cost allocation, not a selling-price recommendation','SubX')
    table(['Active cooperatives','Registered members','VPS / cooperative / month','VPS / member / month'],[[x['cooperatives'],fmt(x['members']),f"Rp{x['vps_per_cooperative_month_idr']:,.0f}",f"Rp{x['vps_per_registered_member_month_idr']:,.2f}"] for x in r['target']['snapshots']],[110,120,155,W-385])
    add('Fixed VPS invoice: <b>Rp280,000/month</b>, or <b>Rp3,360,000 for 12 months</b> at the same rate. Excludes domain, off-host backup, email, support, development, payment fees and unconfirmed taxes. No customer-acquisition cadence is assumed. Capacity varies with usage, not member count alone.')
    add('Illustrative transaction demand: all 13 cooperatives active for a full month, one deposit/member and one repayment for 20% of members gives <b>7,800 financial writes/month</b>, or 93,600 across 12 full months. This is an assumption, not observed monthly demand. Monthly totals do not predict the size of a 09:00 login or collection-day spike.')
    add('<b>Attachment scenario:</b> 6,500 members x 300 KB = 1.95 GB of originals. Forty-eight hourly full copies would be about 93.6 GB before compression, database and originals. This is a scenario, not a measured archive size. Existing uploader rejects individual encrypted objects above 128 MiB; increasing that cap alone does not solve full-copy retention.','SmallX')
    page()

    title(10,'What this does not prove')
    add('Use <b>39 busy staff + 260 busy members</b> as the validated short-duration mixed-workload reference. At the target distribution this is three busy staff and twenty busy members per cooperative. It does not prove that all 130 staff and 6,500 members can act simultaneously, or establish the largest supported registered population.')
    table(['Gap / risk','Next evidence needed'],[
        ['Short duration','A 2-4 hour regional mixed run, then a day-long endurance test, before describing the result as a soak or leak test.'],
        ['Unbracketed mixed capacity','Intermediate sustained steps between 39/260 and 65/650, one dimension at a time; include explicit recovery after overload. No break/recovery ceiling was measured here.'],
        ['Generator geography','Repeat from an Indonesian/regional generator and retain a US comparison. Record VPS datacenter region. Public route includes cross-region network/TLS/Cloudflare time.'],
        ['Backups / cron overlap','Primary backups and daily jobs were paused. The backup job pauses the API for a consistent snapshot. Measure availability and latency with normal scheduled maintenance; redesign archive limits/retention before real document scale.'],
        ['Identity / shared-network login','No production Firebase throughput measurement; central stress used simulated private-origin source IPs. Test real public NAT/shared-IP login policy and central deep links.'],
        ['Missing product workloads','No OCR, photo upload, large document library, PDF export bursts, Excel bulk import, full-browser rendering or full-scale migration.'],
        ['Instrumentation resolution','~5-second CPU/database samples, limited traced requests, no per-query tracing or precise pool-wait/event-loop spans. Averages cannot identify a unique bottleneck.'],
        ['Data representativeness','Synthetic deterministic traffic; 20% borrowers, two saving accounts/member, 24-month history. Real cooperative skew, query mix and collection peaks may differ.']],[140,W-140])
    add('Operational controls after testing','SubX')
    add('Application mail was blocked during test traffic, then restored. Temporary GitHub synthetic secrets/environment and the SSH diagnostic tunnel were removed. Backup, daily and health jobs succeeded; timers are enabled; final health_ok = 1. CI and staging deployment succeeded at <b>1b10613ac18364a5b3d1501df3bd41dfa582f935</b>. Runtime source is unchanged from the measured application revision. Production and Contabo were not used.')
    page()

    title(11,'Complete stage inventory')
    add('PASS/FAIL means the criteria configured in that run. Local diagnostics and invalid runs remain visible and are not pooled with the external capacity recommendation. Planned durations can differ from actual elapsed duration when a run stops early. Full machine-readable inventory is in all_stages.csv.','SmallX')
    table(['Distributed phase','Staff / members','Plan sec','Requests / failed','Status'],[[x['label'].replace('target-',''),f"{x['staff']} / {x['members']}",x['planned_seconds'],f"{x['requests']:,} / {x['failed']:,}",'PASS' if x['passed'] else 'FAIL'] for x in d['inventory'][:8]],[155,80,55,130,W-420])
    add('Excluded as steady-capacity evidence: target-base (bootstrap login overlap), target-soak (operator interruption), target-origin-diagnostic (background workload and shared synthetic identities). target-warm-base and target-warm-soak are local public-route diagnostics; they are not the external runner results.','SmallX')
    table(['Isolated / local-public stage','Load','Plan sec','Requests / failed','Status'],[[x['label'].replace('fixed-',''),str(x['staff'] or x['members'] or 'arrival rate'),x['planned_seconds'],f"{x['requests']:,} / {x['failed']:,}",'PASS' if x['passed'] else 'FAIL'] for x in d['inventory'][8:]],[165,70,55,130,W-420])
    add('members-2000-origin is INVALID for server capacity because the SSH tunnel exited with poll: Invalid argument. members-2000 and members-2000-proxy were stopped early after failures. Local run labels encode offered logins/sec for login-* and complete journeys/sec for journey-10, rather than virtual users.','SmallX')
    page()

    title(12,'Evidence and analysis files')
    add('The accompanying ZIP is designed for Excel, Python, R or a BI tool. It contains sanitized measurements only. Authentication tokens, cookies, passwords, request/response bodies, IPs and trace IDs are omitted. requests.csv.gz contains <b>114,170</b> individual requests from the three primary external phases. The larger private fixture/auth files are not exported.')
    table(['File','How to use it'],[
        ['phase_summary.csv','Pooled count, failures, p50/p95/p99/max for each phase, profile and category.'],
        ['endpoint_summary.csv','Per-endpoint tails for each phase; check N before comparing p99.'],
        ['latency_60s.csv','Non-overlapping 60-second completion windows; inspect window_seconds for the final partial bucket.'],
        ['generator_metrics.csv','Per-process CPU seconds and event-loop p99 for each external worker; no host-level generator utilization.'],
        ['resources_5s.csv','CPU normalized to whole host, memory, runtime active/wait/lock sessions. Samples only within measured phases.'],
        ['paired_client_upstream.csv','Matched client and upstream durations; subset only. Do not interpret percentile differences as additive breakdowns.'],
        ['requests.csv.gz','Individual normalized-path measurements, UTC timestamp and WIB clock, synthetic coop number, profile/category, latency, status and success.'],
        ['all_stages.csv','All external/local/invalid stages, their results and exclusion notes.'],
        ['source_manifest.json / analysis.json','Input SHA-256 hashes plus aggregate analysis used to build this report.'],
        ['methodology.txt','Timezones, percentile method, sampling and privacy notes.']],[160,W-160])
    add('Source references','SubX')
    add('<b>External load run:</b> <link href="https://github.com/PTIJK/siskop_v3/actions/runs/47615839428" color="#126E82">GitHub Actions run 47615839428</link>. Runner job 145975636391 confirms Azure centralus. Original artifact retention is seven days; the sanitized local bundle remains available.','SmallX')
    add('<b>Final CI/deploy:</b> <link href="https://github.com/PTIJK/siskop_v3/actions/runs/47620296903" color="#126E82">GitHub Actions run 47620296903</link>; 1,776 backend tests passed. Measured application revision: dfc25053f6ab5bcde94a22e320341f8c0484ccc0. External harness revision: b4f8c7e18e7e3194dcfb63f862fcf7270c74c696.','SmallX')
    add('<b>Recorded inputs:</b> load-test-capacity-2026-12-06.json; pre-fix load-test-2026-12-06.json; 78 external per-cooperative result files; capacity-metrics.ndjson; capacity-timing.ndjson. The source manifest records exact byte hashes. The report was generated offline from these saved measurements; no new test or server connection was made for report generation.','SmallX')
    add('<b>Recalculation:</b> sort every selected request latency and take element ceil(N x p) for p95 / p99 (one-based); include failures. For overall throughput, divide completed request count by the common phase wall-clock interval including final drain. Per-minute samples are completion-time buckets, not sliding or cumulative percentiles.','SmallX')

    page()
    title(13,'Throughput and endpoint tails')
    chart('07_throughput',245)
    add('The top panel shows completed API requests, not login arrivals or browser page loads. The bottom panel shows configured active virtual users, not instantaneous in-flight requests. Reduced throughput at a larger closed-loop load can reflect longer responses; it does not independently identify the bottleneck. Gaps are warmup intervals.','SmallX')
    add('Slowest endpoint P99s in the 15-minute mixed run','SubX')
    selected=sorted([x for x in d['endpoints'] if x['phase']=='target-cloud-soak' and x['count']>=100],key=lambda x:x['p99'],reverse=True)[:8]
    table(['Profile','Normalized API path','N','p95 ms','p99 ms'],[[x['profile'],x['path'],fmt(x['count']),fmt(x['p95']),fmt(x['p99'])] for x in selected],[43,280,55,65,W-443])
    add('Only endpoints with at least 100 observations are ranked here. The full endpoint matrix for every external phase, including lower-count endpoints, is in endpoint_summary.csv. The data bundle also includes throughput_30s.csv. Normalized :id values represent synthetic record IDs.','SmallX')

    def footer(canvas,doc):
        canvas.saveState();canvas.setStrokeColor(colors.HexColor('#D5DCE4'));canvas.line(40,42,A4[0]-40,42)
        canvas.setFont('Helvetica',8);canvas.setFillColor(colors.HexColor('#596778'));canvas.drawString(40,28,'NEXCOOP / HOSTINGER STAGING / 06 DEC 2026 / WIB (UTC+07)');canvas.drawRightString(A4[0]-40,28,str(doc.page));canvas.restoreState()
    path=OUT/'NexCoop-Hostinger-Capacity-Report-2026-12-06.pdf'
    SimpleDocTemplate(str(path),pagesize=A4,rightMargin=40,leftMargin=40,topMargin=43,bottomMargin=55,title='NexCoop Hostinger capacity analysis - 6 December 2026',author='NexCoop').build(flow,onFirstPage=footer,onLaterPages=footer)
    with zipfile.ZipFile(OUT/'NexCoop-Capacity-Analysis-Data-2026-12-06.zip','w',zipfile.ZIP_DEFLATED) as z:
        for f in sorted((OUT/'data').iterdir()):z.write(f,'data/'+f.name)
        for f in sorted((OUT/'charts').glob('*.png')):z.write(f,'charts/'+f.name)
        for f in sorted((OUT/'charts').glob('*.svg')):z.write(f,'charts/'+f.name)
    print(json.dumps({'pdf':str(path),'data_zip':str(OUT/'NexCoop-Capacity-Analysis-Data-2026-12-06.zip'),'chapters':13}))


if __name__=='__main__':
    if sys.argv[1:]==['charts']:charts()
    elif sys.argv[1:]==['pdf']:pdf()
    else:raise SystemExit('Use charts or pdf; this script reads recorded data only.')
