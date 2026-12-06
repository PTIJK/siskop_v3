"""Public Hostinger-only capacity run from an external Linux generator."""
import json
import os
import shutil
from urllib.request import Request, urlopen
from capacity_campaign import distributed, PRIVATE

try:
    release=json.load(urlopen(Request('https://nextcoop.tech/release.json',headers={'User-Agent':'NexCoop-Capacity-QA/1.0'}),timeout=15))
    setup=json.loads((PRIVATE/'load-test-session.json').read_text())
    assert release['commit']==setup['commit'] and release['environment']=='hostinger-staging'
    base=distributed(3,25,120,'target-cloud-base')
    peak=distributed(5,50,120,'target-cloud-peak') if base['pass'] else None
    if peak and peak['pass']:distributed(10,50,120,'target-cloud-all-staff')
    staff,members=(5,40) if peak and peak['pass'] else (3,20) if base['pass'] else (1,10)
    soak=distributed(staff,members,900,'target-cloud-soak')
    assert soak['pass'],'No passing sustained target workload; retain the failed capacity evidence'
finally:
    out=PRIVATE/'results';out.mkdir(exist_ok=True)
    for pattern in ['load-test-target-cloud-*.json','capacity-target-cloud-*.json']:
        for path in PRIVATE.glob(pattern):
            data=json.loads(path.read_text())
            assert data['label'].startswith('target-cloud-')
            text=json.dumps(data)
            assert not any(key in text for key in ['accessToken','refreshToken','edgeSecret','password'])
            shutil.copy2(path,out/path.name)
