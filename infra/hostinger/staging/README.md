# Contabo staging

`staging` deploys to `https://nextcoop.tech`; tenant `demo.nextcoop.tech` uses
the same release. The Compose project `nexcoop-contabo-staging` uses a fresh
PostgreSQL cluster at `/srv/nexcoop/staging/postgres` on Contabo. The former
Contabo SISKOP stack at `/srv/siskop/staging` and NexKop production on Hostinger
are separate deployments. The staging application retains its existing runtime
identifier for compatibility with its web and API release checks.

## Runtime

Native Nginx terminates Cloudflare Origin TLS and forwards to the web container.
The web container signs central/tenant API requests and shares the API's private
network namespace. PostgreSQL, API and web have no published Docker ports and
cannot connect directly to the internet. Uploaded files use `/srv/nexcoop/staging/uploads`.
The application's API is same-origin at `https://nextcoop.tech/api`; the existing
`api.nextcoop.tech/healthz` remains a separate origin infrastructure check.

Staging uses email/password accounts in its own database, with bcrypt hashes and
short-lived signed identity tickets. It does not use Firebase Auth, Hosting,
Storage or Cloud Run. Production keeps its existing identity provider by default.
Google login, email verification/reset and MFA enrollment are unavailable here.
Financial operations requiring fresh MFA remain protected and cannot be exercised
with these local accounts. Do not treat this as production authentication parity.
Billing stays a placeholder pointing to `Info@inovasijayakarsa.id`.

Outbound email is disabled on Contabo. The former Hostinger mail relay setup
is specific to that host.

Initial accounts are `operator@nextcoop.tech` and `demo@nextcoop.tech`. Generated
passwords are stored in Contabo's root-only `secrets/seed.env`. Use synthetic
data only.

## Release

Push to `staging` runs `.github/workflows/ci.yml`: verify, build immutable GHCR
images, obtain an ephemeral Tailscale identity, and invoke the forced-command
deployer. GitHub environment `hostinger-staging` allows only `staging`.
OIDC additionally restricts the exact repository, branch, environment and workflow.
The staging CI tag reaches only TCP 2224 on the Contabo Tailscale address.
The `hostinger-staging` GitHub environment name is retained for its existing
OIDC binding. The SSH key secret is `CONTABO_STAGING_SSH_KEY`.

The separate CI SSH key cannot open a shell, forward ports or select a command.
The root-owned receiver accepts a bounded JSON release request, checks the active
GitHub run and successful verification job, confirms the current branch head,
and verifies image revision labels. It takes a backup before migrating existing
data and checks web/API release agreement before reloading Nginx.

A failed application rollout restores the previous images and proxy destination.
Database migrations are not reversed automatically: use compatible migrations and
a separately verified backup for any destructive change. The application deploy
does not update root-owned infrastructure scripts; synchronize reviewed changes
to those explicitly as an operator.

## Backup and monitoring

The backup timer encrypts the database manifest, dump and uploaded files with the
operator's recovery public key. The API is briefly paused while the database and
file snapshot are captured. Deployment and scheduled backups share a lock.
Encrypted objects go to the existing private GCS bucket under
`hostinger/staging/hourly/`; this is off-host backup, not application hosting.
The staging job identity can create objects only under that prefix and write
monitoring metrics. It cannot read/delete backups and is not mounted in the API.

Local health checks cover API/database readiness, backup freshness, disk, memory,
Tailscale and certificate expiry. External monitoring checks `/release.json` over
HTTPS. Enable staging timers and alert policies only after the first successful
release and backup. QA/prod monitoring is independent.
An hourly local timer retries the existing idempotent daily calculations, including
trial expiry/purge and billing, inside the staging API. Scheduler endpoints stay
unavailable publicly; Firebase identity recovery is not scheduled here.

Before relying on recovery, decrypt an uploaded backup with the off-server private
key, restore into a disposable verification database and compare every table's
count/content digest with the encrypted manifest. Verify the file archive digest
and safe extraction separately. Never restore over the running staging database
as a test. Keep a second secure copy of the recovery key outside this laptop.

## Checks

```sh
node --test infra/hostinger/staging/web.test.mjs
python3 -m unittest discover -s infra/hostinger/staging -p 'test_*.py' -v
pnpm --filter @siskop/backend test -- tests/staging-local.test.ts
```

After release, check central login, workspace handoff, demo setup, member routing,
cookie isolation, blocked forged gateway headers, release SHA, and browser network
traffic for unexpected Firebase calls. Confirm old production is still serving
its original release before calling the migration complete.

## Capacity settings

The Contabo staging API uses a six-connection runtime database pool. API and
PostgreSQL are each capped at two CPUs and use a private Docker network. The
Contabo virtual host keeps a separate edge secret and accepts requests from
Cloudflare ingress and local health checks.

Only Cloudflare's published source ranges may supply `CF-Connecting-IP`. Review
`cloudflare-real-ip.conf` when Cloudflare updates its ranges. Nginx overwrites the
edge assertion; the web gateway authenticates it and binds the client IP into its
API signature. Existing production gateways retain their original behavior when
no client-IP callback is supplied. Rate limits stay enabled, including the shared
limit for people behind the same public IP.

The native Nginx `worker_connections` ceiling is 4096 per worker (the default
768 was exhausted during the 2,000-session test). `configure_capacity.py` saves
and validates that host setting too. This ceiling counts proxied upstream
connections as well as client connections; it is not a concurrent-user quota.
