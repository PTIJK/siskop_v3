"""Read fixture integrity and Hostinger-only capacity diagnostics."""
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from bootstrap import SSH,PRIVATE
phase=sys.argv[1]
assert phase in ['before','after','diagnostic']
cooperative=os.getenv('SISKOP_LOAD_TEST_COOP')
assert cooperative is None or cooperative in [f'{n:02d}' for n in range(1,14)]
script=r"""
import json,re,sys,subprocess
from datetime import datetime,timezone
sys.path.insert(0,'/srv/nexcoop/staging')
import host
host.validate()
root=host.ROOT/'load-test-8000'
f=json.loads((root/('cooperative-'+COOP+'.json' if COOP else 'fixture.json')).read_text())
t=f['tenantId'];assert re.fullmatch('c[a-z0-9]{24}',t)
def query(s):return json.loads(host.sql(s))
report={'phase':PHASE,'tenant_id':t,'fixture_only':True,'captured_utc':datetime.now(timezone.utc).isoformat()}
if PHASE!='diagnostic':
 report['counts']=query(f'''SELECT json_build_object('members',(SELECT count(*) FROM "Member" WHERE "tenantId"='{t}'),
 'savings',(SELECT count(*) FROM "Saving" WHERE "tenantId"='{t}'),'saving_transactions',(SELECT count(*) FROM "SavingTransaction" WHERE "tenantId"='{t}'),
 'loans',(SELECT count(*) FROM "Loan" WHERE "tenantId"='{t}'),'loan_payments',(SELECT count(*) FROM "LoanPayment" WHERE "tenantId"='{t}'),
 'installments',(SELECT count(*) FROM "LoanInstallment" WHERE "tenantId"='{t}'),'journal_entries',(SELECT count(*) FROM "JournalEntry" WHERE "tenantId"='{t}'),
 'journal_lines',(SELECT count(*) FROM "JournalLine" WHERE "tenantId"='{t}'),'staff',(SELECT count(*) FROM "User" WHERE "tenantId"='{t}'));''')
 report['integrity']=query(f'''SELECT json_build_object(
 'saving_balance_mismatches',(SELECT count(*) FROM "Saving" s LEFT JOIN (SELECT "savingId",sum(CASE WHEN type='WITHDRAWAL' THEN -amount ELSE amount END) balance FROM "SavingTransaction" WHERE "tenantId"='{t}' GROUP BY "savingId") x ON x."savingId"=s.id WHERE s."tenantId"='{t}' AND s.balance IS DISTINCT FROM coalesce(x.balance,0)),
 'loan_balance_mismatches',(SELECT count(*) FROM "Loan" l LEFT JOIN (SELECT "loanId",sum(amount) paid FROM "LoanPayment" WHERE "tenantId"='{t}' GROUP BY "loanId") x ON x."loanId"=l.id WHERE l."tenantId"='{t}' AND l."remainingAmount" IS DISTINCT FROM l."totalAmount"-coalesce(x.paid,0)),
 'loan_schedule_balance_mismatches',(SELECT count(*) FROM "Loan" l LEFT JOIN (SELECT "loanId",sum("principalDue"+"interestDue"-"principalPaid"-"interestPaid") remaining FROM "LoanInstallment" WHERE "tenantId"='{t}' GROUP BY "loanId") x ON x."loanId"=l.id WHERE l."tenantId"='{t}' AND l."remainingAmount" IS DISTINCT FROM x.remaining),
 'journal_unbalanced_or_missing_lines',(SELECT count(*) FROM "JournalEntry" e LEFT JOIN (SELECT "journalEntryId",sum(debit-credit) delta,count(*) n FROM "JournalLine" WHERE "tenantId"='{t}' GROUP BY "journalEntryId") x ON x."journalEntryId"=e.id WHERE e."tenantId"='{t}' AND (coalesce(x.n,0)<2 OR x.delta<>0)),
 'unposted_journals',(SELECT count(*) FROM "JournalEntry" WHERE "tenantId"='{t}' AND status<>'POSTED'),
 'duplicate_journal_sources',(SELECT count(*) FROM (SELECT "sourceType","sourceId" FROM "JournalEntry" WHERE "tenantId"='{t}' GROUP BY 1,2 HAVING count(*)<>1) x),
 'duplicate_test_write_notes',(SELECT count(*) FROM (SELECT note FROM (SELECT note FROM "SavingTransaction" WHERE "tenantId"='{t}' AND note LIKE 'LT8K-%' UNION ALL SELECT note FROM "LoanPayment" WHERE "tenantId"='{t}' AND note LIKE 'LT8K-%') q GROUP BY note HAVING count(*)<>1) x),
 'transactions_without_exactly_one_journal',(SELECT count(*) FROM (SELECT id,'SAVING_TRANSACTION' kind FROM "SavingTransaction" WHERE "tenantId"='{t}' UNION ALL SELECT id,'LOAN_PAYMENT' FROM "LoanPayment" WHERE "tenantId"='{t}') s LEFT JOIN (SELECT "sourceId","sourceType"::text kind,count(*) n FROM "JournalEntry" WHERE "tenantId"='{t}' GROUP BY 1,2) e ON e."sourceId"=s.id AND e.kind=s.kind WHERE coalesce(e.n,0)<>1),
 'test_deposits',(SELECT count(*) FROM "SavingTransaction" WHERE "tenantId"='{t}' AND note LIKE 'LT8K-%'),
 'test_loan_payments',(SELECT count(*) FROM "LoanPayment" WHERE "tenantId"='{t}' AND note LIKE 'LT8K-%'),
 'cross_tenant_saving_rows',(SELECT count(*) FROM "SavingTransaction" st JOIN "Saving" s ON s.id=st."savingId" WHERE st."tenantId"='{t}' AND s."tenantId"<>st."tenantId"));''')
 assert report['counts']['members']==(500 if COOP else 8000)
 assert all(value==0 for key,value in report['integrity'].items() if not key.startswith('test_')),report['integrity']
report['database']=query("SELECT json_build_object('bytes',pg_database_size('siskop_staging'),'stats',(SELECT row_to_json(s) FROM pg_stat_database s WHERE datname='siskop_staging'),'tables',(SELECT json_agg(t) FROM (SELECT relname,n_live_tup,seq_scan,seq_tup_read,idx_scan FROM pg_stat_user_tables ORDER BY seq_tup_read DESC LIMIT 15) t));")
report['containers']=[]
for name in ['nexcoop-staging-api','nexcoop-staging-postgres']:
 info=json.loads(host.run(['docker','inspect',name]))[0]
 item={'name':name,'started':info['State']['StartedAt'],'restarts':info['RestartCount'],'oom_killed':info['State']['OOMKilled']}
 from pathlib import Path
 cgroup=Path('/sys/fs/cgroup/system.slice/docker-'+info['Id']+'.scope')
 if cgroup.exists():
  item['cpu_stat']=(cgroup/'cpu.stat').read_text();item['memory_events']=(cgroup/'memory.events').read_text();item['io_stat']=(cgroup/'io.stat').read_text()
 report['containers'].append(item)
host.write(root/(PHASE+('-'+COOP if COOP else '')+'.json'),report)
print(json.dumps(report))
""".replace('PHASE',repr(phase)).replace('COOP',repr(cooperative))
r=subprocess.run(SSH+['python3 -c '+shlex.quote(script)],capture_output=True,text=True,timeout=100)
if r.returncode:
 (PRIVATE/'load-test-inspect-error.log').write_text(r.stderr)
 raise SystemExit('Fixture inspection failed; private diagnostics saved')
report=json.loads(r.stdout)
(PRIVATE/f'load-test-{phase}{"-"+cooperative if cooperative else ""}.json').write_text(json.dumps(report,indent=2))
print(json.dumps({k:v for k,v in report.items() if k!='database'}))
