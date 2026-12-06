"""Report private staging readiness and backup freshness without contacting Firebase."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import host
from deploy import probe
from storage import google, PROJECT


def main():
    os.umask(0o077)
    host.validate()
    now = datetime.now(timezone.utc)
    healthy = True
    try:
        release = json.loads((host.ROOT / 'state/last-deployed.json').read_text())
        probe(release['commit'])
        if host.sql('SELECT 1;') != '1':
            healthy = False
    except Exception:
        healthy = False
    disk = os.statvfs(host.ROOT)
    free = disk.f_bavail * disk.f_frsize
    memory = dict(line.split(':', 1) for line in Path('/proc/meminfo').read_text().splitlines())
    if free < 10 * 1024 ** 3 or int(memory['MemAvailable'].split()[0]) < 512 * 1024 or os.getloadavg()[1] > 2 * os.cpu_count():
        healthy = False
    cert = subprocess.run(['openssl', 'x509', '-in', '/etc/ssl/certs/nexcoop-staging.pem', '-checkend', '2592000', '-noout'], capture_output=True)
    if cert.returncode:
        healthy = False
    tailnet = json.loads(host.run(['tailscale', 'status', '--json']))
    node = tailnet.get('Self', {})
    if tailnet.get('BackendState') != 'Running' or not node.get('Online'):
        healthy = False
    if node.get('KeyExpiry') and (datetime.fromisoformat(node['KeyExpiry'].replace('Z', '+00:00')) - now).total_seconds() < 2592000:
        healthy = False
    try:
        report = json.loads((host.ROOT / 'state/last-backup.json').read_text())
        age = max(0, int((now - datetime.fromisoformat(report['completed_utc'])).total_seconds()))
    except Exception:
        age = 86400
    try:
        daily = json.loads((host.ROOT / 'state/last-daily.json').read_text())
        if (now - datetime.fromisoformat(daily['completed_utc'])).total_seconds() > 10800:
            healthy = False
    except Exception:
        healthy = False
    values = {'health_ok': int(healthy), 'backup_age_seconds': age, 'disk_free_bytes': free}
    series = [{'metric': {'type': 'custom.googleapis.com/nexcoop_hostinger_staging/' + name},
        'resource': {'type': 'global', 'labels': {'project_id': PROJECT}},
        'points': [{'interval': {'endTime': now.isoformat()}, 'value': {'int64Value': str(value)}}]}
        for name, value in values.items()]
    response = google().post(f'https://monitoring.googleapis.com/v3/projects/{PROJECT}/timeSeries', json={'timeSeries': series}, timeout=30)
    if response.status_code != 200:
        raise RuntimeError('Staging metrics upload failed: HTTP ' + str(response.status_code))
    host.write(host.ROOT / 'state/last-health.json', {'completed_utc': now.isoformat(), **values})
    print(json.dumps(values))


if __name__ == '__main__':
    main()
