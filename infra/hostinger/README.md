# Hostinger VPS preparation

Prepared on 5 December 2026. This is a new destination, not the authoritative
application database. The Contabo application and its release pipeline have not
been migrated.

## Access and capacity

- Host: `srv2242978`, Ubuntu 26.04.1 LTS, x86-64.
- Capacity: 2 vCPUs, approximately 8 GiB RAM, 96 GiB root filesystem.
- Tailscale: `100.123.115.78`, `nextcoop-hostinger.tail1b4379.ts.net`.
- Public IPv4: `76.13.193.164`; IPv6: `2a02:4780:59:da24::1`.
- Verified SSH Ed25519 host fingerprint:
  `SHA256:Ytxdz1RrX9IJ5rGIkk4pBKAOPBBMo8gizAWH5RTx56I`.
- The operator chose to retain the existing root account during setup. No new
  administrator or passwordless sudo account was created.
- SSH accepts public keys; password and keyboard-interactive login are disabled.
  The existing private key stays on the operator's Mac.
- The Tailscale node is currently user-owned, without a server tag. Its reported
  node-key expiry is 3 June 2027. Plan server identity/key-expiry management before
  production cutover.

`tailscale-policy.json` is the saved tailnet policy. It permits new connections
to the Hostinger node only from the operator's Mac, only on TCP/22, over either
IP family. OpenSSH still requires the approved key. The preexisting Tailscale SSH
check-mode rule is retained for existing devices; Hostinger uses ordinary
OpenSSH over Tailscale.

Other existing tailnet destinations retain their prior network access. No subnet
routes or exit nodes were advertised or in use during verification. New subnet
routes or exit-node usage need an explicit policy update. Replacing the Mac or
re-registering a node with different addresses also requires reviewing the policy.

## Installed configuration

| Repository file | VPS destination |
| --- | --- |
| `ssh-hardening.conf` | `/etc/ssh/sshd_config.d/00-nexcoop-hardening.conf` |
| `docker-daemon.json` | `/etc/docker/daemon.json` |
| `nexcoop-docker-firewall` | `/usr/local/sbin/nexcoop-docker-firewall` (executable) |
| `docker-firewall.conf` | `/etc/systemd/system/docker.service.d/nexcoop-firewall.conf` |
| `nginx-origin.conf` | `/etc/nginx/sites-available/nexcoop-origin` (enabled by symlink) |
| `cloudflare-ips.json` | `/etc/nexcoop/cloudflare-ips.json` |

Docker Engine 29.10.1 and Compose v5.8.1 were installed from Docker's signed
Ubuntu repository. Container logs rotate at 10 MiB, retaining three files.

UFW is enabled for IPv4 and IPv6, denies incoming traffic by default and allows
outgoing traffic. Incoming allowances are TCP/22 on `tailscale0`, UDP/41641 on
`eth0`, and TCP/443 on `eth0` from 15 official Cloudflare IPv4 ranges and seven
IPv6 ranges. Public TCP/80 remains closed; HTTP redirects happen at Cloudflare.
Tailscale also installs its own netfilter rules; its saved policy limits private
connections to Hostinger independently of UFW.

Docker-published ports can bypass UFW. The Docker service hook rejects new
forwarded connections arriving on `eth0`, including accidentally published
container ports, while preserving established return traffic. It applies to
each Docker IP-family chain that exists at service startup. It currently blocks
public container ingress even from Cloudflare. Native host Nginx handles HTTPS;
future containers must remain private or bound to loopback behind it. Do not
remove the guard to publish a container directly.

The original SSH and UFW files were backed up on the VPS under
`/var/backups/nexcoop-bootstrap/20261205T144348Z`. The temporary firewall recovery
timer was stopped after a fresh SSH connection succeeded.

## DNS preparation

`nextcoop.tech` was added to Cloudflare Free. With the operator's explicit
approval, Hostinger saved these nameservers:

- `bingo.ns.cloudflare.com`
- `west.ns.cloudflare.com`

The previous nameservers were `lunar.dns-parking.com` and
`solar.dns-parking.com`. Five existing record values were checked against
Hostinger and public DNS, then imported into Cloudflare. DNS delegation does not
move the application: the apex A record still points to Hostinger parking at
`2.57.91.91` as its configured origin. Cloudflare reports the zone active, and
public NS queries return the assigned Cloudflare nameservers. Proxied public A
queries return Cloudflare edge addresses; they do not expose the origin value.

`dns-before-cloudflare.zone` records the pre-change application DNS values.
Hostinger's downloaded export rendered the null MX target as blank; this copy
uses the confirmed public value `0 .`. Keep that null MX and restrictive SPF/DMARC
until mail for this domain is deliberately configured. Existing Resend sender
configuration has not changed.

An additional proxied A record, `api.nextcoop.tech` to `76.13.193.164`, publishes
the new origin's infrastructure health response. It does not publish the
business API or switch the existing frontend upstream.

## HTTPS origin

Ubuntu Nginx 1.28.3 serves `api.nextcoop.tech`. Only `/healthz` returns HTTP 200
with `{"status":"ok","service":"nexcoop-origin"}`; all other application paths
return 503 until a reviewed candidate is installed. This health response proves
the proxy/TLS path, not database or business-application readiness. Unknown TLS
hostnames are rejected.

The approved Cloudflare Origin CA certificate covers only `api.nextcoop.tech`.
It is valid until 5 December 2027 at 15:05 UTC. Its private key was generated on
the VPS, remains root-only at `/etc/ssl/private/nexcoop-api.key` (0600), and was
never copied to the browser, repository or Mac. The public certificate is at
`/etc/ssl/certs/nexcoop-api.pem`. SHA-256 fingerprint:
`09:1E:DF:AC:A2:F6:02:DC:00:ED:C3:0B:FF:41:54:49:8A:B7:1A:5B:02:1F:B2:2C:3E:43:64:C2:78:3E:B4:C0`.

Cloudflare uses Full (strict), Always Use HTTPS, and the operator-approved
zone-wide TLS 1.2 minimum. TLS 1.3 remains enabled. The Universal edge certificate
is active and managed by Cloudflare. The Origin CA certificate is not publicly
trusted: keep the API record proxied and the origin restricted to Cloudflare.

Cloudflare Browser Integrity Check remains enabled. Automated public checks
must identify their application with a descriptive User-Agent, such as
`NexCoop-Infra-QA/1.0`; Python's generic urllib identifier was rejected with error
1010. The named Python client succeeded without disabling protection or posing
as a browser. See [Cloudflare's 1010 guidance](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/).

The checked-in Cloudflare network list is a dated snapshot, not an automatic
update mechanism. Direct retrieval from this VPS returned 403; the applied
values were verified against both official sources from the operator's client.
Revalidate the ranges before future firewall changes. The QA health monitor now
warns within 30 days of origin-certificate expiry. Renewal is still manual.

## Private QA candidate

`/srv/nexcoop/qa` contains a separate, root-only QA destination. It uses the
already deployed SISKOP release, verified against its successful Cloud Build:

- Commit: `27135524e5a32ce55117f18705de7e29c5f4927e`.
- Build: `2f281888-04cc-4fba-a89b-b7bc05f466d0`.
- API image ID: `sha256:56deab1425e59cf4e846711a4b8ab70d4cf77d4a4be14f5c3ca2b827c0c7f900`.
- PostgreSQL image ID: `sha256:e443cc7244d2e461d857a77890cd9f3f796731f0a5d0b8b8107836bb09fa1013`.

The exact images were exported from Contabo, transferred through a private GCS
artifact using an object-scoped temporary read token, checked by SHA-256, loaded
and inspected on Hostinger. No registry login or operator OAuth credential was
persisted there. The local working tree was not built or deployed.

`compose.qa.yaml` runs `nexcoop-qa-api` and `nexcoop-qa-postgres` on the
`nexcoop-hostinger-qa-database` **internal** Docker network. Neither container
publishes a port. Host-side readiness connects to the container's current private
address, signing a read-only pricing request with a fresh QA gateway secret.
The database has a 2 GiB memory limit and the API has a 1 GiB limit.

QA database passwords and signing secrets were generated independently. The
API has no host credential mounts, no Resend/payment credentials, no production
Firebase identity and no external network route. Firebase account provisioning
is disabled. No business scheduler points to this candidate. The existing
entrypoint name `contabo.js` is reused; its runtime database contract is unchanged.
Nginx still returns 503 for every public application path.

The restored database contains real source data, not an anonymized fixture.
Keep it private. This is a backend candidate for infrastructure QA; frontend
flows, uploads, Firebase identity and email delivery require a separate sandbox
before a production cutover.

## Monitoring and backup

- `nexcoop-qa-health.timer`: readiness/DB, disk space, memory, load, Tailscale
  connectivity and node-key expiry, and origin-certificate expiry every five
  minutes. Thresholds: 10 GiB free disk, 512 MiB available memory, five-minute
  load no greater than twice the vCPU count, 30 days before either expiry.
- External Google Monitoring uptime check: `https://api.nextcoop.tech/healthz`
  every five minutes, validating TLS and the expected origin-service response.
  This checks the HTTPS path; private application readiness is monitored separately.
- Three enabled alert policies cover local health, backup freshness/reporter
  absence, and external origin availability. Notifications reuse the existing
  operator channel for `yudith.octo@gmail.com`. Health failures persist for five
  minutes before alerting; backups alert after 90 minutes, reporter absence after
  15 minutes. Existing Contabo monitoring is unchanged.
- `nexcoop-qa-backup.timer`: hourly at minute 17, with up to 30 seconds jitter.
  Persistent timers catch a missed run after downtime. Each run obtains a
  consistent read-only PostgreSQL snapshot using `siskop_backup`, records every
  public table's row count and content fingerprint, then encrypts the custom
  dump and manifest with CMS AES-256-GCM. It verifies CRC32C/size acknowledgments
  after uploading and records object generations and SHA-256 checksums.
- Off-host destination: `gs://siskop-d0f8c-db-backups/hostinger/qa/`.
  Hourly QA backups expire after two days; source-import artifacts expire after
  seven days. Existing backup lifecycle rules are preserved. Local hourly copies
  older than two days are removed only after confirmed upload; source/failed or
  unrecognized directories are not automatically deleted.
- Jobs use `nexcoop-hostinger-qa@siskop-d0f8c.iam.gserviceaccount.com`, with only
  metric-write permission and object-create permission restricted to that QA
  prefix. Live IAM probes confirmed that object read, delete and writes outside
  the prefix return 403. The bucket remains private with public-access prevention.

Installed job files are `ops.py`, `pg_backup.py` and `test_ops.py` under the QA
root, plus the four `nexcoop-qa-*.service`/`.timer` files in `/etc/systemd/system`.
The jobs virtualenv reuses `infra/contabo/siskop/requirements.txt`; no new library
was introduced. Python jobs, backup directories and credentials are root-only.
The writer identity is not mounted into the API container.

## Restore rehearsal and operator commands

The source snapshot was downloaded again from its uploaded GCS object
generations before restoring it into the empty QA database. All **98 tables and
23,860 rows** matched the snapshot's per-table content fingerprints. A backup
created on Hostinger was then uploaded, downloaded, authenticated/decrypted and
restored into a separate `nexcoop_restore_check_<dump-hash>` database, with every
table verified again. See `qa-validation.json` for the recorded evidence.
The latest QA backup has 23,862 rows: its two extra `RequestMetricHourly` rows
were produced by the candidate's own readiness/QA requests. It matched its own
snapshot manifest; no source rows were changed on Contabo.

Restore uses a lock, checks the full archive SHA-256 before changing a schema,
and refuses to overwrite any populated QA database or existing verification
database. Both refusal paths were exercised on the actual VPS. Ten regression
tests also cover corruption, simultaneous restore operators, table-set mismatch,
backup identity, upload limits/scope, retention and candidate isolation.

From the repository root, SSH with the public host key verified out of band:

```sh
ssh -i ~/.ssh/id_hostinger_nexcoop -o IdentitiesOnly=yes \
  -o StrictHostKeyChecking=yes -o UserKnownHostsFile=infra/hostinger/ssh_known_hosts \
  root@100.123.115.78
```

On the VPS:

```sh
/srv/nexcoop/qa/jobs-venv/bin/python /srv/nexcoop/qa/ops.py status
systemctl list-timers --all 'nexcoop-qa-*'
systemctl start nexcoop-qa-backup.service
journalctl -u nexcoop-qa-backup.service -u nexcoop-qa-health.service --since today
```

For another off-host restore verification, first create a new successful backup
using the command above. On the operator's Mac, with `gcloud` authenticated as
`yudith.octo@gmail.com`, the SSH key loaded, and Homebrew OpenSSL 3 installed:

```sh
python3 infra/hostinger/restore_qa.py hourly
```

This helper fetches only the reported object generations using the operator's
local access, verifies ciphertext checksums, decrypts the manifest locally and
streams the dump into the guarded QA restore operation. It saves encrypted
downloads and the verification report in the ignored `private/roundtrip-hourly/`
directory. Repeating a restore for the same dump is deliberately refused; create
a fresh backup instead. `source` is only for initializing a completely empty QA
database; it cannot replace the current candidate.

The new QA recovery private key is **only on the operator's Mac**, at
`infra/hostinger/private/recovery/backup-private.pem`; the matching recipient
certificate is alongside it. Only the public recipient certificate was copied
to servers. **Store a separate copy of this private key in a secure recovery
vault before relying on these backups for production.** Losing this Mac and
its key would make these encrypted QA backups unrecoverable. Never commit the
key or the jobs identity; the whole `private/` directory is gitignored.

The initial infrastructure bootstrap and `bootstrap_qa.py` are one-time setup
operations. They refuse an existing destination. Do not rerun old Contabo
bootstrap/deploy/restore scripts on Hostinger, change their host guards, or use
the QA writer identity as a runtime/restore identity.

## Verification completed

- Fresh SSH-key sessions worked after password login was disabled and after UFW
  was enabled. Public IPv4 and IPv6 TCP/22 probes timed out from the Mac.
- Tailscale accepted the policy with seven access tests. Fresh IPv4 and IPv6 SSH
  sessions from the Mac succeeded. Read-only probes from the old Contabo VPS to
  Hostinger TCP/22 were blocked over both IP families; SSH access to Contabo from
  the Mac still worked.
- Restarting Docker reapplied the guard; running its script twice did not
  duplicate the rule.
- A temporary official Nginx container returned HTTP 200 over host loopback.
- Its published TCP/18090 port was unreachable from the Mac through public IPv4;
  the `DOCKER-USER` drop counter recorded the probe packets.
- The temporary firewall probe container was removed. The private application
  and database candidate described above was subsequently installed.
- Public HTTPS health returned 200 through Cloudflare with TLS 1.2 from the Mac
  and TLS 1.3 from the VPS. The Mac's system TLS libraries cannot force TLS 1.3,
  so that assertion was made with the VPS's supported curl/OpenSSL stack.
- Cloudflare rejected TLS 1.0 and 1.1 with protocol-version alerts. HTTP health
  redirected to HTTPS. Direct origin TCP/443 probes timed out over IPv4 and IPv6.
- The parked root domain still returned HTTPS 200 with Full (strict) enabled.

## Before application migration

1. Plan server identity/key-expiry management and operator recovery access.
2. Securely duplicate the recovery key, choose production backup retention and
   exercise operator alert delivery and complete server recovery. QA backups
   cover PostgreSQL's public schema/data; they do not back up uploaded files,
   Firebase identities or every host secret/configuration.
3. Select and review the intended production release. The existing immutable
   candidate is ready for infrastructure QA; the unrelated dirty checkout must
   not be deployed wholesale.
4. Complete sandbox frontend/login/upload/integration flows and capacity tests.
   Gateway signatures and negative auth checks passed; a full user login and
   outbound delivery have not been exercised on this isolated candidate.
5. Prepare production runtime credentials, private Nginx upstream, scheduler
   ownership and rollback. Preserve the isolation until that cutover is approved.
6. Take a fresh source backup and restore after fencing old writers. The current
   QA snapshot is dated and must never replace newer live data. Switch production
   traffic/job ownership only in a separately approved cutover.
