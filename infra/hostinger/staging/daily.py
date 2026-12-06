"""Run the existing daily calculations inside the isolated staging API."""
from datetime import datetime, timezone
import fcntl
import json
import os
import host
from deploy import probe


def check_result(result):
    if not isinstance(result, dict) or not {'billing', 'savingsInterest', 'loanKol', 'chargeGeneration'}.issubset(result):
        raise ValueError('Unexpected daily job result')
    def failed(value):
        return isinstance(value, dict) and (value.get('failed', 0) > 0 or any(failed(item) for item in value.values()))
    if failed(result):
        raise ValueError('Staging daily calculations need a retry')


def main():
    os.umask(0o077)
    host.validate()
    with (host.ROOT / 'state/deploy.lock').open('a') as operation:
        fcntl.flock(operation, fcntl.LOCK_EX | fcntl.LOCK_NB)
        release = json.loads((host.ROOT / 'state/last-deployed.json').read_text())
        probe(release['commit'])
        script = """const {runDailyScheduler}=await import('./apps/backend/dist/modules/scheduler/service.js');
const {db}=await import('./apps/backend/dist/lib/db.js');
try { console.log(JSON.stringify(await runDailyScheduler())); } finally { await db.$disconnect(); }
"""
        result = json.loads(host.run(['docker', 'exec', 'nexcoop-staging-api', 'node', '--input-type=module', '-e', script], timeout=600))
        check_result(result)
        host.write(host.ROOT / 'state/last-daily.json', {'completed_utc': datetime.now(timezone.utc).isoformat(), 'commit': release['commit']})
        print(json.dumps({'daily_completed': True, 'environment': 'hostinger-staging'}))


if __name__ == '__main__':
    main()
