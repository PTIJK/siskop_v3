"""Provision only the Hostinger QA backup writer and its separate monitoring."""
import argparse
import json
import os
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'contabo/siskop'))
import provision_google as existing

PROJECT = 'siskop-d0f8c'
ACCOUNT = 'yudith.octo@gmail.com'
BUCKET = 'siskop-d0f8c-db-backups'
LABELS = {'application': 'siskop', 'environment': 'hostinger-qa'}
PRIVATE = Path(__file__).resolve().parent / 'private'
BASE = f'https://monitoring.googleapis.com/v3/projects/{PROJECT}/'


def request(method, url, data=None, missing=False):
    token = existing.gcloud('auth', 'print-access-token').strip()
    req = Request(url, method=method, data=json.dumps(data).encode() if data is not None else None,
                  headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json',
                           'User-Agent': 'NexCoop-Hostinger-Setup/1.0'})
    try:
        with urlopen(req, timeout=30) as response:
            body = response.read()
            return json.loads(body) if body else {}
    except HTTPError as error:
        if missing and error.code == 404:
            return None
        raise RuntimeError(f'Google Cloud operation failed: {method} HTTP {error.code}') from None


def find(collection, display_name):
    items = []
    token = ''
    while True:
        result = request('GET', BASE + collection + ('?pageToken=' + quote(token, safe='') if token else ''))
        items.extend(item for item in result.get(collection, []) if item.get('displayName') == display_name)
        token = result.get('nextPageToken', '')
        if not token:
            break
    if len(items) > 1:
        raise ValueError('Duplicate Hostinger monitoring resources require review')
    if items and items[0].get('userLabels') != LABELS:
        raise ValueError('Refusing a monitor without the Hostinger QA ownership labels')
    return items[0] if items else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--enable', action='store_true')
    parser.add_argument('--environment', choices=['qa', 'staging'], default='qa')
    args = parser.parse_args()
    global LABELS
    env = args.environment
    LABELS = {'application': 'siskop', 'environment': 'hostinger-' + env}
    title = 'QA' if env == 'qa' else 'staging'
    prefix = 'hostinger/' + env + '/'
    os.umask(0o077)
    PRIVATE.mkdir(mode=0o700, exist_ok=True)
    existing.KEYS = PRIVATE / 'jobs-identity'
    existing.KEYS.mkdir(mode=0o700, exist_ok=True)
    identity = existing.identity('nexcoop-hostinger-' + env)
    assert identity == 'nexcoop-hostinger-' + env + '@siskop-d0f8c.iam.gserviceaccount.com'
    member = 'serviceAccount:' + identity
    metrics_role = existing.role('siskopBackupMetrics', ['monitoring.timeSeries.create'])
    project_policy = json.loads(existing.gcloud('projects', 'get-iam-policy', PROJECT, '--format=json'))
    if any(member in binding.get('members', []) and binding['role'] != metrics_role for binding in project_policy.get('bindings', [])):
        raise ValueError('QA identity has unexpected preexisting project privileges')
    existing.gcloud('projects', 'add-iam-policy-binding', PROJECT, '--member=' + member,
                    '--role=' + metrics_role, '--condition=None')
    iam_url = f'https://storage.googleapis.com/storage/v1/b/{BUCKET}/iam'
    policy = request('GET', iam_url + '?optionsRequestedPolicyVersion=3')
    binding = {'role': 'roles/storage.objectCreator', 'members': [member], 'condition': {
        'title': 'nexcoop-hostinger-' + env + '-create-only',
        'expression': "resource.name.startsWith('projects/_/buckets/" + BUCKET + "/objects/" + prefix + "')"}}
    bindings = policy.setdefault('bindings', [])
    if any(member in item.get('members', []) and item != binding for item in bindings):
        raise ValueError('QA identity has unexpected bucket privileges')
    if binding not in bindings:
        policy['version'] = 3
        bindings.append(binding)
        request('PUT', iam_url, policy)
    bucket_url = f'https://storage.googleapis.com/storage/v1/b/{BUCKET}'
    bucket = request('GET', bucket_url)
    if bucket.get('iamConfiguration', {}).get('publicAccessPrevention') != 'enforced':
        raise ValueError('The backup bucket must prevent public access')
    lifecycle = bucket.get('lifecycle', {'rule': []})
    for kind, age in [('hourly', 2), ('source', 7)]:
        rule = {'action': {'type': 'Delete'}, 'condition': {'age': age, 'matchesPrefix': [prefix + kind + '/']}}
        overlaps = [item for item in lifecycle['rule'] if any(prefix.startswith('hostinger/' + env + '/') for prefix in item.get('condition', {}).get('matchesPrefix', []))]
        for item in overlaps:
            if rule['condition']['matchesPrefix'][0] in item['condition']['matchesPrefix'] and item != rule:
                raise ValueError('QA backup lifecycle differs; review retention before changing it')
        if rule not in lifecycle['rule']:
            lifecycle['rule'].append(rule)
    request('PATCH', bucket_url + '?ifMetagenerationMatch=' + bucket['metageneration'], {'lifecycle': lifecycle})
    for name, unit in [('health_ok', '1'), ('backup_age_seconds', 's'), ('disk_free_bytes', 'By')]:
        metric = 'custom.googleapis.com/nexcoop_hostinger_' + env + '/' + name
        if request('GET', BASE + 'metricDescriptors/' + quote(metric, safe='/'), missing=True) is None:
            request('POST', BASE + 'metricDescriptors', {'type': metric, 'metricKind': 'GAUGE',
                'valueType': 'INT64', 'unit': unit, 'displayName': 'NexCoop Hostinger ' + title + ' ' + name})
    channel_name = 'projects/siskop-d0f8c/notificationChannels/10141731247449536711'
    channel = request('GET', 'https://monitoring.googleapis.com/v3/' + channel_name)
    if channel.get('type') != 'email' or channel.get('labels', {}).get('email_address') != ACCOUNT:
        raise ValueError('Monitoring recipient differs from the approved operator')
    uptime = find('uptimeCheckConfigs', 'NexCoop Hostinger ' + title + ' origin HTTPS')
    if uptime is None:
        uptime = request('POST', BASE + 'uptimeCheckConfigs', {
            'displayName': 'NexCoop Hostinger ' + title + ' origin HTTPS', 'userLabels': LABELS,
            'period': '300s', 'timeout': '10s',
            'monitoredResource': {'type': 'uptime_url', 'labels': {'project_id': PROJECT, 'host': 'api.nextcoop.tech' if env == 'qa' else 'nextcoop.tech'}},
            'httpCheck': {'requestMethod': 'GET', 'useSsl': True, 'port': 443, 'path': '/healthz' if env == 'qa' else '/release.json',
                          'validateSsl': True, 'acceptedResponseStatusCodes': [{'statusValue': 200}]},
            'contentMatchers': [{'content': '"service":"nexcoop-origin"' if env == 'qa' else '"environment":"hostinger-staging"', 'matcher': 'CONTAINS_STRING'}]})
    metric_filter = lambda name: 'resource.type="global" AND metric.type="custom.googleapis.com/nexcoop_hostinger_' + env + '/' + name + '"'
    definitions = [
        ('NexCoop Hostinger ' + title + ' local health', [{'displayName': 'Candidate, disk, memory, load, TLS or Tailscale expiry needs attention',
            'conditionThreshold': {'filter': metric_filter('health_ok'), 'comparison': 'COMPARISON_LT',
                'thresholdValue': 1, 'duration': '300s', 'trigger': {'count': 1}}}]),
        ('NexCoop Hostinger ' + title + ' backup freshness', [
            {'displayName': 'No successful off-host backup for 90 minutes', 'conditionThreshold': {
                'filter': metric_filter('backup_age_seconds'), 'comparison': 'COMPARISON_GT',
                'thresholdValue': 5400, 'duration': '0s', 'trigger': {'count': 1}}},
            {'displayName': 'QA reporter absent for 15 minutes', 'conditionAbsent': {
                'filter': metric_filter('backup_age_seconds'), 'duration': '900s', 'trigger': {'count': 1}}}]),
        ('NexCoop Hostinger ' + title + ' public origin', [{'displayName': 'External HTTPS origin health check failing', 'conditionThreshold': {
            'filter': 'resource.type="uptime_url" AND metric.type="monitoring.googleapis.com/uptime_check/check_passed" AND metric.labels.check_id="' + uptime['name'].rsplit('/', 1)[-1] + '"',
            'comparison': 'COMPARISON_LT', 'thresholdValue': 1, 'duration': '300s',
            'aggregations': [{'alignmentPeriod': '300s', 'perSeriesAligner': 'ALIGN_FRACTION_TRUE'}], 'trigger': {'count': 1}}}])]
    policies = []
    for name, conditions in definitions:
        item = find('alertPolicies', name)
        if item is None:
            item = request('POST', BASE + 'alertPolicies', {'displayName': name, 'combiner': 'OR', 'enabled': False,
                'userLabels': LABELS, 'notificationChannels': [channel_name], 'conditions': conditions,
                'alertStrategy': {'autoClose': '86400s'}, 'documentation': {'mimeType': 'text/markdown',
                'content': 'Inspect only /srv/nexcoop/' + env + ' on srv2242978 and NexCoop ' + title + ' units. Do not change Contabo, live gateways or schedulers. Runbook: infra/hostinger/README.md in PTIJK/siskop_v3.'}})
        if args.enable and not item.get('enabled'):
            item = request('PATCH', 'https://monitoring.googleapis.com/v3/' + item['name'] + '?updateMask=enabled',
                           {'name': item['name'], 'enabled': True})
        policies.append({'name': item['name'], 'enabled': item.get('enabled', False)})
    report = {'identity': identity, 'storage_scope': 'create only: gs://' + BUCKET + '/' + prefix,
              'channel': channel_name, 'recipient': ACCOUNT, 'uptime': uptime['name'], 'policies': policies}
    (PRIVATE / ('monitoring-' + env + '.json')).write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
