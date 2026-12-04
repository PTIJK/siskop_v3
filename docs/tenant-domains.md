# Tenant addresses and account access

Tenant namespace: `koperasi.inovasijayakarsa.id`.

Each koperasi has one permanent `Tenant.id`. Users, members, transactions and
roles belong to that ID. The `slug` is its editable address, for example
`lini-usaha.koperasi.inovasijayakarsa.id`. A user is a person who signs in;
the user is not the tenant. Changing an address never changes the tenant ID.

## Login and registration

```mermaid
flowchart TD
  A[Open tenant subdomain] --> B[Gateway resolves koperasi]
  B --> C[Google or email/password login]
  C --> D[Firebase verifies identity]
  D --> E[Backend looks up User by firebaseUid]
  E --> F{User.tenantId matches this address?}
  F -->|Yes| G[Issue host-only session and open dashboard]
  F -->|No| H[Deny access]
```

Users do not enter a slug on the Firebase login form. The hostname selects the
koperasi, while the verified Firebase UID selects the person. Every authenticated
API request and refresh must agree with that koperasi. Platform administrators
use the central site. Legacy staff passwords and the separate member portal
remain supported, with the same hostname checks.

Registration, Xendit checkout, payment callbacks and registration recovery stay
at `https://siskop-d0f8c.web.app`. Once routing is activated, registration generates
a lowercase address from the koperasi name plus a random suffix. An unpaid
koperasi cannot use its tenant site. Only verified payment activates it and
returns its canonical tenant login URL. New Resend confirmations use that URL;
an email payload already queued remains unchanged for reliable retries.

## Package policy

- `SubscriptionPackage.customSubdomainEnabled` is an explicit capability; names
  such as “Premium” have no special meaning in code. Existing packages default
  to false until a platform administrator edits them.
- Package upgrades remain managed by the platform administrator through the
  existing package assignment workflow. There is no new upgrade checkout.
- An active koperasi with an eligible, unexpired package can change its address
  through **Konfigurasi → Alamat Workspace**. A null billing date follows the
  existing platform-managed assignment behavior and has no expiry.
- The caller needs `config.update` and a fresh Firebase login for their own UID.
  One successful change is allowed every **365 elapsed days**, including across
  package renewals. Failures and saving the same name do not consume allowance.
- Downgrading or expiry disables further changes but retains the current address.
- Old names remain reserved for the same tenant and redirect to its current
  address. Other tenants cannot claim them. The reservation belongs to the
  tenant for its lifetime; deleting that tenant also removes its reservations.
- There is no administrative cooldown bypass in this implementation.

## Module boundaries

| Location | Responsibility |
| --- | --- |
| `apps/backend/src/modules/tenant-domains/policy.ts` | Pure hostname, reserved-name and cooldown rules |
| `tenant-domains/service.ts` | Use cases; depends on repository, identity-verifier and clock interfaces |
| `tenant-domains/repository.ts` | Prisma adapter, scoped lookups, row locks and atomic history/reservations |
| `tenant-domains/gateway.ts`, `middleware.ts` | Signed host verification and request tenant enforcement |
| `tenant-domains/routes.ts` | Typed HTTP validation and permission checks |
| `apps/frontend/src/features/workspace-domain/` | Tenant context, alias redirects and address settings |
| `apps/backend/src/modules/identity-provisioning/` | Firebase creation adapter and durable recovery ledger |
| `infra/tenant-web/` | Shared frontend server, API proxy and deployment tooling |
| `packages/types/src/tenant-domain.ts` | Shared API contracts |

The existing authentication, onboarding, configuration and package modules call
these boundaries. No koperasi receives a separate frontend build or database.
The Node gateway serves the existing Vite app through Firebase App Hosting and
streams API/uploads to a fixed Cloud Run candidate revision. It strips supplied
assertion headers, signs method/path/host/time and preserves host-only cookies.
The API verifies the signature and browser origin; raw forwarded headers cannot
select a tenant. API responses are private and not cached. Old aliases reject API
writes and direct users to their canonical login.

Migrations are additive: package capability, timestamp, reservation/history
tables, existing slug backfill and an identity provisioning ledger. A database
trigger reserves new slugs even when an older API revision creates a tenant.
Rename operations lock the tenant and atomically update reservations, slug,
timestamp and history. Firebase network calls happen outside these transactions.

## Staff and administrator identities

A staff email belongs to one koperasi. PostgreSQL enforces this across
cooperative staff accounts regardless of email case and also limits each
Firebase identity to one staff record. Central sign-in opens the assigned
koperasi directly. Legacy staff can still open their koperasi's `/login/legacy`
route, and members use `/anggota/login`.

Before rollout, resolve any existing duplicate staff emails or shared
identities with the affected koperasi. The migration stops on conflicts and
preserves existing account records.

With `FIREBASE_ACCOUNT_PROVISIONING_ENABLED=true`, staff creation and platform
creation of admins/koperasi owners first record a generated Firebase UID in
`IdentityProvisioning`, then create that identity through Firebase Admin. The
application user and the LINKED ledger state commit in one locked transaction.
PostgreSQL stores `firebaseUid`, `authProvider`, and a null `passwordHash`.
Passwords are passed to Firebase only and never written to the ledger.

An existing Firebase email is not adopted automatically. An operator must verify
ownership before linking an existing account. Existing database-only accounts
are not silently migrated by this feature. Firebase-backed admin email edits
are rejected until an explicit identity-update workflow is implemented.

Recovery is an operator command, not a scheduled task. Run it with the API's
database/Firebase environment and runtime identity after investigating failed
creation attempts:

```sh
node apps/backend/dist/modules/identity-provisioning/reconcile.js
```

It processes at most 100 operations per invocation. After 15 minutes without an
update, PENDING, CLEANUP_REQUIRED and interrupted REMOVING entries are checked.
Linked application users are retained; only abandoned UIDs owned by this ledger
are removed. A late creator cannot commit after recovery claims its operation.
Provider cleanup failures stay retryable. No password is needed for recovery.
The runtime's custom IAM role grants Firebase user create/get/delete only.

### Privileged staff MFA

NexCoop uses Firebase Authentication with Identity Platform for authenticator
app codes (TOTP). In **Admin platform → Autentikator staf**, a platform admin
can require TOTP for platform and koperasi administrators and for staff who
can change users, roles, or configuration. Each change needs a fresh code and
is recorded in the audit log. On Contabo, application-level staff MFA
enforcement, changes to the MFA setting, and enrollment cleanup are deferred
until `STAFF_MFA_ROLLOUT_ENABLED=true` is set on the API. Firebase still prompts
staff who already enrolled. When the rollout is enabled, Contabo defaults to
Off for ordinary staff until a platform admin saves a different setting. Other
runtimes continue to use `STAFF_MFA_REQUIRED` as their fallback.

**Nonaktifkan untuk staf biasa** removes TOTP from ordinary staff accounts
that have an email/password credential. It keeps TOTP for platform admins,
staff who manage users, roles, or configuration, and staff allowed to request
or approve disbursements. Other factors and accounts without a password
credential are preserved. Staff whose TOTP was removed must enroll again if
TOTP is subsequently required for them. Cleanup starts when the setting is
saved, or on the first identity recovery run for the Contabo default. The
scheduler continues pending work every 15 minutes.
A staff role change, reactivation, or invitation accepted with TOTP can queue new
work while Off is active. Ordinary staff cannot enroll through NexCoop while Off
is active.

Before using Off in production, have an authorized IAM operator add
`firebaseauth.users.update` to the existing `siskopContaboAuth` custom role in
the SISKOP project after reviewing the diff. Preserve the other permissions and
the runtime service account binding. The bootstrap script deliberately stops
on an existing role mismatch. Verify that the identity recovery scheduler is
enabled. The switch checks the runtime's effective permission with Cloud
Resource Manager before saving Off.

Before requiring TOTP, verify enrollment and recovery for privileged staff.
While TOTP is required, the API rejects privileged sessions without a verified
second factor, including existing sessions and legacy password-only logins.
Member sign-in is separate. Financial approval requirements are configured
independently.

### Financial approvals

Set `FINANCIAL_APPROVAL_REQUIRED=true` after staging verifies MFA enrollment and fresh TOTP for
at least two eligible staff accounts per koperasi and two platform admins.
A new member loan disbursement stays pending until a second staff member
with loan create and update permissions approves it for the same unit.
Referral partner payout-account changes require a second platform admin.
Both people verify their identity with a new TOTP sign-in. Verification is
valid for two minutes and is consumed once. Requests expire after 24 hours.
The daily scheduler clears bank details from expired payout requests and
retains the request metadata and audit trail.
Historical migration opening balances remain in the migration workflow.

### Open books

The first-login guide reviews the registered cooperative profile, account
mappings, and SHU rules where the subscription includes them. Excel imports
can be applied in multiple groups without opening the books. A setup
administrator compares the imported member count, savings balance, and
remaining loan principal against the old books, reviews the trial balance,
and confirms **Buka buku**. A workspace with no opening data can open directly.
The API blocks live financial posting until opening is recorded in the audit log.
Opening adjustments and Excel import remain available during the final setup step.
When financial approval is enabled and loan products are configured, the API
also checks for two eligible TOTP-enrolled staff sharing an active unit.
One-seat trials can open their books. Loan disbursement stays blocked on the
one-seat trial even if financial approval is disabled globally. For paid
workspaces with financial approval enabled, NexCoop checks the selected loan
unit before submission and checks it again before approval.

## Local verification

Use a dedicated PostgreSQL instance at `127.0.0.1:55433` with the synthetic
`postgres` / `local-test-only` credentials. Do not use the developer database or
Cloud SQL for integration tests: they delete tenant rows. Create separate
databases `siskop_landing_test` and `siskop_tenant_preview` in that local instance.

From the repository root, with dependencies installed and Prisma generated:

```sh
bash infra/tenant-web/verify-local.sh
python3.11 -m unittest discover -s infra/firebase/tests
```

For a browser preview, run these in separate terminals:

```sh
pnpm --filter @siskop/mobile exec vite build
node infra/tenant-web/package-member-app.mjs
firebase emulators:start --only auth --project demo-siskop-tenants --config infra/tenant-web/emulators.json
bash infra/tenant-web/preview-api.sh
node infra/tenant-web/preview.mjs
```

The preview uses ports 9109 (Firebase Auth), 3051 (API) and 3050 (gateway/Vite).
It explicitly blanks Xendit and Resend credentials. Its seed refuses other
database names, hosts or Firebase projects. Production rejects Firebase Auth
emulator configuration.

Open `http://alpha-preview.koperasi.localhost:3050/login` or
`http://beta-preview.koperasi.localhost:3050/login`. Fixture accounts are
`alpha@tenant-preview.test` and `beta@tenant-preview.test`, password
`Preview-only-123`. They are synthetic emulator accounts. A rename is persisted
in the preview database; the initial URL then redirects to the renamed address.

Check matching login, wrong-tenant denial, dashboard reload, a fresh-auth rename,
annual cooldown/history, old alias redirection and unknown-tenant rejection.
An emulator Google flow does not replace a real hosted Google sign-in test.

## Deployment and activation

The `main` trigger already uses `_TENANT_HOSTING=true` with `siskop-ci-smoke` as
the smoke tenant. Cloud Build updates the Contabo API and PostgreSQL first,
publishes Firebase App Hosting `siskop-tenants` in `asia-southeast1`, then
publishes central Firebase Hosting. The release coordinator fills the API
origin in `apphosting.yaml` and publishes the prebuilt browser assets. Use the
[deployment runbook](../infra/firebase/CONTINUOUS-DEPLOYMENT.md) for the release
sequence, smoke checks and recovery after a partial rollout.

For DNS changes, use the [DNS record sheet](tenant-domain-dns.md) and check
`node infra/tenant-web/domain-setup.mjs status` for `HOST_ACTIVE`,
`OWNERSHIP_ACTIVE` and `CERT_ACTIVE`. First-time setup uses
`infra/tenant-web/setup-access.mjs` to configure the runtime binding, Firebase
Auth namespace and source bucket access. Coordinate any `TENANT_GATEWAY_SECRET`
rotation between App Hosting and Contabo. The secret belongs in runtime configuration.

Validate tenant-domain changes with two active test tenants. Check both login
providers, session isolation after reload, cross-tenant access denial, member
login, platform login and sandbox payment when the change affects those flows.
Compare release markers on the central and wildcard sites. See the original
[verification record](tenant-domain-verification.md) for earlier hosted checks.

The main trigger keeps `_TENANT_RENAME_ENABLED=false`. Before enabling renames,
grant the capability to the intended package and verify a rename, its alias
and the annual allowance. If reverting a rename rollout, disable new renames
and retain the tables and reservation trigger that protect prior addresses.
