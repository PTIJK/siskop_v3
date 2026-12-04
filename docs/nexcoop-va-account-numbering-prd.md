# NexCoop — VA-compatible member account numbering

**PRD / technical design v1.0 | 4 December 2026 | Proposed for engineering approval**
Scope: Siskop backend, PostgreSQL/Prisma, web and mobile clients, imports and future bank integration. Read-only repository assessment; no repository or database changes performed.

## 1. Decision and objectives

Adopt a permanent, globally unique 10-character numeric member account number: `CCCMMMMMMM`, where CCC identifies the cooperative (Tenant), and MMMMMMM is a monotonically allocated member sequence within that cooperative. This is not a bank account or a virtual account (VA). Keep the existing CUID primary key and human-readable `Member.memberId` unchanged. A member with multiple cooperative units or savings products has one number per tenant, not one per unit or product. Membership in another tenant is a different member record. No balance, loan, journal, membership or login identity is renumbered.

Success: 100% of eligible members have exactly one canonical number, zero duplicate or cross-tenant resolutions, zero unexplained financial differences, all creation paths use one allocator, legacy references remain resolvable, and bank activation is independently gated. Non-goals: live bank onboarding, custody/settlement contract selection, payment allocation policy changes, historical ledger rewriting, and production execution in this PRD.

## 2. Evidence and current-state assessment

Repository: [PTIJK/siskop_v3](https://github.com/PTIJK/siskop_v3), main tree returned at `6cbbe2549402234b7ffe9cd49b6749beb9bc6e1f`. Generator blob `b690724293830ff548a4d3e43cefa7ab3bd5e175`; schema blob `60eb31b2b19f6f9cf966ad9b7319465ecad4e280`. Read-only GitHub file reads and indexed searches for `accountNumber`, `generateAccountNumber`, `ACC-`, `member.create`, `member.createMany`; 47 accountNumber search results, nine generator results. Search is not a complete local checkout/AST audit; dynamic references, unindexed files, external clients and deployed branch differences remain a release gate. No live database inspected.

- [Generator](https://github.com/PTIJK/siskop_v3/blob/6cbbe2549402234b7ffe9cd49b6749beb9bc6e1f/apps/backend/src/lib/id-generator.ts): single generator uses random 10-digit number with `ACC-`, checks existence then returns; bulk uses a Set and global lookup via `withoutTenantScope`. Neither reserves the identifier against concurrent writers. DB unique constraint catches collisions, not a guarantee of successful creation. `generateMemberId` independently uses count+1 by tenant/month, also race-prone.
- [Schema](https://github.com/PTIJK/siskop_v3/blob/6cbbe2549402234b7ffe9cd49b6749beb9bc6e1f/apps/backend/prisma/schema.prisma): `Member.id` CUID PK; `tenantId` FK to Tenant (cascade); `memberId` and `accountNumber` required globally unique strings; NIK unique per tenant and nullable. Tenant slug is mutable; `journalSeq` already demonstrates atomic counter pattern. CooperativeUnit belongs to Tenant; not the cooperative identifier. `Account` is chart of accounts (tenant/code unique), not Member.accountNumber. Member relations include savings, loans, unit memberships, POS sales, credit repayments, login grants, registration requests, collector assignments, stall contracts and charges. Preserve internal keys and relations. Schema has no dedicated member VA field evidenced by the accountNumber scan; verify any separately named bank models before implementation.

### 2.1 Confirmed writer inventory

Paths below relative to `apps/backend/src/modules/`; links refer to the reviewed commit via repository base above.

| File / evidence | Required change |
|---|---|
| `members/service.ts` L94–105 | Manual create currently allocates before `withQuota`; move both identifiers into transaction, preserve unit membership and audit. |
| `members/registration.service.ts` L84–95 | Approval currently allocates before `withQuota`; lock/recheck pending request inside transaction; atomically create member and mark approved. Public submission alone must not allocate. |
| `migration/excel-apply-routes.ts` L115–119 | Allocate only new member candidates in existing transaction; matched records retain number; receipt/replay idempotency. |
| `migration/kopkar-publish.ts` L295–299 | Same for publication; no renumber on existing record match or corrections. |
| `migration/kopkar-activate-tmp.ts` L32–39 | Bulk reserve only new members after quota check; preserve temporary memberId and identity-unverified semantics. |
| `migration/importer.ts` L142–151 | Bulk allocation with stable source-row mapping; current memberId built in memory from cutoff month; replace unsafe independent sequence generation. |
| `apps/backend/prisma/seed.ts` | Replace hardcoded ACC fixtures with allocator or explicit isolated test fixtures. |
| `apps/backend/scripts/preview-tenant-domains.ts` | Upsert create branches use synthetic account numbers; use allocator in create branch only. |

### 2.2 Confirmed consumer inventory

| Layer / files | Impact / required verification |
|---|---|
| Backend `members/service.ts` L19–22, 50–52 | Selects accountNumber and searches substring; add tenant-scoped legacy exact lookup; canonical search remains string. |
| `member-auth/service.ts` L31–37 | Profile serializer; refresh cached profile; do not alter login credentials or subject IDs. |
| `savings/service.ts` L115, 165, 182, 200 | List/detail/member summary; keep accountNumber string and transaction target IDs unchanged. |
| `loans/service.ts` L116, 131, 438, 567 | List/detail/collections; preserve loan IDs and member linkage. |
| `konsumen/credit.service.ts` L89–98, 165, 201 | Credit summary and member lookup; retain member IDs. |
| `packages/types/src/{member,user,savings,konsumen}.ts` | Existing accountNumber string contracts; additive canonical field during transition; no numeric conversion. |
| Web `pages/members/{MembersPage,MemberFormPage,MemberDrawer,MemberDetailPage}.tsx` | List, success screen, drawer, detail; display canonical after cutover, legacy secondary only where authorized. |
| Web `components/shared/MemberPicker.tsx`, `pages/savings/{OpenAccountForm,SavingsPage,DepositWithdrawFlow}.tsx`, `pages/loans/{NewLoanPage,LoanDetailPage}.tsx` | Search, display, picker; submit stable member/saving/loan IDs; label internal number separately from VA. |
| Mobile `pages/member/ProfilePage.tsx`, `pages/members/{MembersPage,MemberDetailPage}.tsx`, `pages/savings/SavingsPage.tsx`, `pages/loans/LoanDetailPage.tsx` | Display/profile and typed response models; preserve leading zeros and refresh after rollout. |
| Tests `members.test.ts`, `member-registration-internal.test.ts` | Replace ACC regex expectation after cutover; test both formats during expansion. |
| Tests `member-access.test.ts`, `pricing-entitlements.test.ts`, `pricing-migration-plan.test.ts`, `pricing-migration-apply.test.ts`, `excel-apply-routes.test.ts`, `kopkar-rat-archive.test.ts` | Direct synthetic writes; explicit legacy fixtures and canonical factory. Numeric legacy fixture `9000000001` proves format alone cannot classify legacy. |
| Docs `03-ERD-SISKOP.md`, `05-DB-Schema-SISKOP.md`, `08-QA-Test-Plan-SISKOP.md`, `09-QA-Test-Cases-SISKOP.md`, `migration/MIGRATION-FIELD-MAPPING.md`, `migration/2026-10-31-migration-ui-plan.md` | Update contracts and QA; preserve historical design notes as superseded. |
| Initial migration `20260728045148_init_merged_schema/migration.sql` | Historical schema; never edit applied migration. |

### 2.3 Mandatory exhaustive audit before merge

Run on pinned main and actual deployment branch, then attach file/line manifest and owner signoff. Review every result, including nested Prisma writes, raw SQL, upserts, serializers, reports, receipts, CSV/XLSX, import matching, caches, offline clients, webhooks, tenant provisioning/deletion, data repair and third-party integrations. The repository tree also surfaced `scripts/import-kopkar-umsurabaya.ts`, `migration/kopkar-verified-members.ts`, `members/provisional-corrections.ts`, `identity-provisioning/reconcile.ts`, member portal/access and tenant provisioning paths; their direct account-number behavior is not established by the indexed results. Verify them rather than assume no impact.

```sh
rg -n -i 'account.?number|generateAccountNumbers?|ACC-|no.?rekening|nomor.?rekening|virtual.?account' apps packages infra docs
rg -n 'member\.(create|createMany|createManyAndReturn|upsert|update|delete)|INSERT INTO.*Member|UPDATE.*Member|members:\s*\{' apps packages
rg -n 'parseInt|Number\(|\.slice\(|\.substring\(|\.replace\(' apps/frontend apps/mobile apps/backend
```

Inspect generated clients, database views/triggers and external contracts separately; exclude irrelevant COA references with documented reasons. No claim of exhaustive consumer coverage until this gate passes.

## 3. Numbering policy (proposed)

- CCC `001`–`999`, `000` reserved; capacity 999 lifetime cooperative identifiers per namespace. MMMMMMM `0000001`–`9999999`, zero reserved; capacity 9,999,999 allocations per cooperative. Codes and committed numbers never reused, even after deletion, merger, tenant slug change or deactivation. No annual reset. Gaps permitted; no wraparound. Platform capacity alert at 80/90/95%; exhaustion blocks allocation with explicit error and requires a new version of the scheme, not silent widening.
- Example tenant `001`, sequence 1 =&gt; `0010000001`; tenant `002`, sequence 1 =&gt; `0020000001`. Treat all identifiers as strings in API, DB, CSV/XLSX and UI; preserve leading zeros, reject whitespace, Unicode digits, decimals and scientific notation. Regex `^[0-9]{10}$` plus nonzero segments and authoritative tenant/code association. Never infer identity solely from prefix. No user-selected numbers or direct edits.
- Codes allocated globally, independent of tenant slug, registration number, unit and bank. Assign only real production cooperative tenants (define treatment of demo/trial tenants with product owner; default separate environment namespace, production trials consume code only on approved enrollment). Existing inactive members also backfilled; VA eligibility separate. Tenant transfer creates new membership and number; retain old mapping and reconcile balances via separately approved process.
- Privacy: sequential identifiers are enumerable; never credentials or proof of ownership. Authenticate and authorize every lookup; rate limit, mask logs, audit privileged access.

## 4. Data model and invariants

Additive Prisma migration plus explicit SQL constraints/triggers (names illustrative; generate and review actual migration). Keep existing `Member.accountNumber` unchanged during expansion. New `canonicalAccountNumber String? @unique` is authoritative once assigned; `accountNumber` becomes canonical compatibility projection only after cutover. Do not overload `memberId`.

| Proposed model | Fields and constraints |
|---|---|
| CooperativeNumberRegistry | `code String @id` (3 digits, nonzero), `tenantId String? @unique`, `originalTenantId String @unique`, `lastMemberSeq Int default 0` (0..9999999), state ACTIVE/RETIRED, createdAt, retiredAt. Tenant FK SET NULL on deletion; immutable originalTenantId/code, registry never deleted. |
| CooperativeCodeCounter | singleton id, lastCode Int 0..999; atomic allocation, no reset. |
| MemberNumberRegistry | `number String @id`, `cooperativeCode` FK, `sequence Int`, `tenantIdSnapshot`, `memberIdSnapshot` (CUID), `memberPk String? @unique` FK SET NULL, `state` ACTIVE/RETIRED, timestamps; unique(code, sequence), unique(memberIdSnapshot); check number = code || padded sequence. Permanent tombstones. |
| MemberAccountAlias | `value String @id` globally reserved across all legacy values, `tenantIdSnapshot`, `memberIdSnapshot`, nullable member FK SET NULL, `kind` LEGACY, createdAt, source, migrationRunId; immutable ownership. |
| NumberingRun | id, tenant, mode, state, plan hash, cursor, counts, started/finished, actor, version, errors; audit manifest per member with old/new values. |
| BankVAProfile | id, bank/provider, environment, namespace (bank-confirmed uniqueness scope), prefix string, version, length rule, composition mode, filler/checksum specification, status DRAFT/APPROVED/RETIRED, approval metadata; credentials in secret manager, not here. |
| MemberVirtualAccount | id, tenantId, memberPk, profileId/version, namespace, vaNumber string nullable until assigned, providerRef, purpose, state, idempotency key, timestamps; unique(namespace, vaNumber) across all states, unique(profileId, memberPk, purpose) for a static VA; immutable number once assigned. Retain tombstones on member deletion. |
| BankEvent / Settlement / Outbox | provider namespace + event/transaction identity unique, raw payload hash, amount/currency, VA mapping, status, journal reference, attempts, timestamps; encrypted restricted payload retention. |

Cross-table canonical/legacy collision protection: add permanent `AccountIdentifierReservation(value PK, tenantIdSnapshot, memberIdSnapshot, kind)` shared by both registries. Populate all legacy values before allocation. Every alias/canonical insert must reserve same value in same transaction; trigger or restricted stored procedure enforces ownership and kind. If a candidate is already a legacy reservation, skip it permanently (including same owner unless explicit audited adoption policy; default skip). No canonical number is derived from old numeric-looking values. During expansion all legacy writers must reserve values too or be drained before allocator starts. DB constraints verify tenant association, immutable fields and consistency of Member canonical with registry; composite FK or constraint trigger for cross-table relationships. Restrict registry updates/deletes to allocator/migration role. No cascading deletion of identity history. Retention/privacy review required for tombstones; no NIK or names in registry.

## 5. Concurrency-safe allocation

Use one service `allocateMemberNumbers(tx, tenantId, count)`; require transaction client, validated tenant context, positive bounded integer count (default max 1000 per allocation). Never call global db or use Math.random/count+1. All writes use primary DB, not cache/replica. Atomic counter update with bound parameters (Prisma tagged `$queryRaw`):

```sql
UPDATE "CooperativeNumberRegistry"
SET "lastMemberSeq" = "lastMemberSeq" + $2
WHERE "tenantId" = $1 AND "state" = 'ACTIVE'
  AND "lastMemberSeq" &lt;= 9999999 - $2
RETURNING "code", "lastMemberSeq";
```

Returned end E gives range E-count+1..E. Row update serializes concurrent allocation for same cooperative; other tenants independent. Use same technique on singleton cooperative counter, then insert registry in same transaction; provisioning locks tenant row and rechecks existing registry first. Retry returns existing code, not another code. Global counter lock only during provisioning. Reference: [PostgreSQL UPDATE RETURNING](https://www.postgresql.org/docs/current/sql-update.html).

Algorithm: acquire existing quota/tenant lock first, then registry row, then member/request rows in documented order (verify existing quota lock implementation; registration locks request consistently after tenant lock). Reserve candidates using `INSERT ... ON CONFLICT DO NOTHING RETURNING value`; for collisions with historical reservations allocate additional candidates under same lock; bound retries/scan and fail closed if capacity exhausted. Generate CUIDs or use returned member IDs correlated by canonical number, not `createManyAndReturn` array position. Insert member, registry/reservation, unit membership, audit and request/import receipt in same transaction; for backfill lock member and recheck canonical null. If transaction aborts, counter and unexposed reservations roll back; committed numbers never recycled. Do not expose numbers or call bank until commit. For bulk imports reserve ranges per existing transaction; do not break existing all-or-nothing financial import semantics. Large imports benchmark lock duration; schedule maintenance if needed. Backfill uses short batches (default 500) and commits checkpoints.

Idempotency: scoped key `(tenantId, operation, requestKey)` plus payload hash and result member IDs; reuse existing IdempotencyKey infrastructure after verifying schema/semantics. Same key/same payload returns committed result; different payload =&gt; 409. Registration request ID and import receipt/source stable row ID serve as natural keys; duplicate NIK follows existing policy, never silently merges. Retry entire transaction on SQLSTATE 40001/40P01 or Prisma P2034, max 3 with jitter; no retry on validation/quota/exhaustion. Unexpected unique violation alerts and aborts; do not blindly retry or skip member rows. Timeout after commit resolved via idempotency lookup. No network side effects in transaction.

Adjacent memberId race: move normal generation inside same serialized tenant transaction; replace count-based allocation with `TenantMemberIdCounter(tenantId, prefix, lastSeq)` seeded from maximum valid suffix, not count; preserve existing format, cutoff-month import semantics and TMP IDs. Bulk allocate range for matching prefix; global unique constraint retained. Define overflow handling (minimum 4-digit padding, existing consumers audited before allowing &gt;4 digits; otherwise explicit capacity error). This is required to make concurrent member creation reliable, not a renumbering of old IDs.

## 6. Bank VA design — independent contract

Investor discussion (28 Nov): PT NexCoop giro and bank-assigned 4–5 digit prefix, 10-digit member account, proposed 16-digit VA. These are proposals, not confirmed bank requirements.

| Prefix length | Direct concatenation | If exactly 16 required |
|---|---|---|
| 4 | 14 digits | 2 extra digits |
| 5 | 15 digits | 1 extra digit |
| 6 (only if bank confirms) | 16 digits | none |

Illustrative only: prefix `1234` + `0010000001` = `12340010000001`; prefix `12345` + same = `123450010000001`. If a bank explicitly approves fixed zero filler between prefix and member number, examples become `1234000010000001` and `1234500010000001` respectively. These are NOT issued VAs. Do not append zeros, checksum, product code or change member length by assumption. Bank may allow variable length, require exact length, reserve digits, assign full VA itself, or mandate different prefix placement.

Profile modes: CONCAT (approved length), TEMPLATE (approved literal/segment/checksum algorithm with version and test vectors), PROVIDER_ASSIGNED (store bank-returned number; no local composition). Validate prefix ASCII digits and exact configured length, template segment lengths and approved output lengths; never truncate. Namespace uniqueness must follow provider contract; enforce cross-profile collision checks within same namespace, including retired VAs. Separate sandbox and production. Prefix changes create new immutable profile version and new VA mapping; never change member number or rewrite old VA. Keep old VA resolvable for late payments; close only after bank confirms. One active static VA per member/purpose/provider as initial design; multiple purposes or dynamic invoice VA require explicit product decision.

Lifecycle DRAFT → APPROVED profile (dual approval) → member VA PENDING → ACTIVE only after provider acknowledgement/verification → SUSPENDED/CLOSED; UNKNOWN/FAILED on timeout/rejection with reconciliation. Use outbox, stable provider idempotency key, query provider before retrying ambiguous create. UI shows only confirmed ACTIVE VA with bank name and payment instructions; never present internal account number as bank-transfer destination. No VA for inactive/unverified members unless bank/compliance explicitly permits. No automatic payment allocation to savings vs loan until product/finance approves.

Bank go-live checklist: written prefix and total length rules; reserved positions/checksum; uniqueness namespace; static/dynamic VA; leading zeros; API idempotency and lookup; amount/currency rules; settlement account ownership, fees, cutoffs, reversal/refund and late-payment policy; webhook signing/replay rules; statements and reconciliation keys; KYC and regulatory responsibilities; sandbox vectors and signed UAT. Product, finance, compliance and bank sign off. Internal numbering can ship before these are known; production VA issuance remains OFF.

## 7. API, UX and validation

During expansion existing `accountNumber` returns legacy value for old records; add nullable `canonicalAccountNumber` and `accountNumberVersion` (LEGACY/V1), document version as projection format, not inferred from regex. New records created after allocator enablement use canonical in both fields. Clients must accept both before rollout. At cutover `accountNumber` returns canonical for all migrated records; keep canonical field as explicit contract. Existing API payloads and resource URLs continue to use internal IDs. Optional privileged legacy lookup endpoint `GET /members/resolve-account?number=...` (proposed) resolves exact reservation under authenticated tenant, returns member ID and canonical number; no global lookup or cross-tenant existence leak. Existing list search may match canonical substring and legacy exact; dedupe by member PK, paginate correctly. No legacy lookup by arbitrary fuzzy matches. Validate account number as server-generated/read-only in create/update schemas; reject supplied values. Errors: 422 invalid format/input, 409 idempotency conflict or exhausted capacity, 503 numbering not provisioned/temporary contention, 404 unknown or other tenant. Use existing error envelope conventions.

Web/mobile: label `No. Rekening Anggota` and `Virtual Account Bank` separately; copy exact string, no thousands separators. Show old number only in authorized member detail/migration support; historical receipts retain original printed identifier. Exports use text cells in XLSX, documented text import in CSV (CSV cannot force spreadsheet type). Do not use formulas to preserve zeros. Invalidate profile/member caches and offline search indexes; stale clients must still resolve legacy values. Public registration form does not expose assigned number before approval. Platform admin view shows code, utilization, migration state and bank profile status; no edit to allocated identifiers.

## 8. Migration and deployment runbook

All steps below are future authorized execution, not performed here. Feature flags: `numberingAllocatorEnabled` (per tenant), `canonicalAccountDisplay` (per tenant), `bankVAProvisioningEnabled` (global + profile + tenant, default false). Flags controlled server-side. Use expand/contract, not destructive migration.

1. Inventory deployed commit, schema, tenant counts, member counts including inactive, distinct legacy values, numeric-looking legacy, null/duplicates, direct writers, external integrations and backups. Confirm code capacity and sequence capacity including collisions. Inspect foreign keys, views, triggers, audit JSON, reports and exports. Establish baseline counts, per-member balances, loan outstanding, journal debit/credit and orphan counts. Take encrypted backup/PITR marker and test restore in isolated staging. Approve plan and maintenance window.
2. Expand schema with nullable canonical field, registries, aliases, counters, run records and indexes; use online index strategy where needed (PostgreSQL concurrent indexes outside transaction); validate constraints after backfill. Deploy compatible readers and writers across all replicas/jobs. Drain old writer versions before enabling allocator; no mixed legacy writer without reservation support. Preserve existing unique constraints.
3. Seed reservations for every current accountNumber verbatim (including non-ACC fixtures or numeric strings). Freeze member creation/deletion/number updates briefly for final delta capture and verify full coverage. Create aliases for legacy values. Do not infer canonical from string shape. Allocate cooperative codes in deterministic `(createdAt,id)` order for approved tenants; persist manifest, no renumber on rerun. Dry-run plan read-only with input fingerprint and estimated collision skips, counts and capacity; actual allocation may differ if new writes occur, require revalidation. No production mutation on dry run.
4. Enable allocator for pilot tenant, then new member creation uses canonical number. Backfill existing members in stable `(createdAt,id)` order, batch 500, including inactive and provisional records. For each tenant, lock registry then candidate members, recheck canonical null; reserve number, insert registry and alias if missing, set canonical, append run item and checkpoint in same transaction. Rerun skips assigned records, verifies mapping, never reallocates. Concurrent new members may interleave; ordering is deterministic only within committed batches, not a promise of historical rank. Do not overwrite identity, balances or `accountNumber` yet. Fail closed on mismatch; quarantine and require operator review. No VA calls.
5. Reconcile pilot, test manual/approval/import/portal and legacy search; verify old/new API clients. Approve display flag. Under short tenant write barrier update legacy `Member.accountNumber` to canonical for migrated rows in batches, preserving aliases; reservation namespace ensures no collisions with other legacy rows. Readers can use canonical projection throughout; no partial cutover visible to unsupported clients. Recheck all consumers, refresh caches, communicate new internal numbers to members (not bank VAs). Repeat tenant waves.
6. After all tenants and external consumers pass, enforce canonical non-null for enrolled tenants via DB trigger/constraint; if every tenant enrolled, validate NOT NULL globally. Keep compatibility field and alias tables indefinitely per retention policy; remove random generator from production paths only after rollback-compatible release verified. No deletion of legacy mapping. Bank integration separately approved.

## 9. Reconciliation and observability

Before/after per tenant: member count and exact CUID set (account for concurrent legitimate creations), active/inactive counts, canonical coverage, registry ownership, legacy alias count, duplicates, prefix mismatches, counter &gt;= max committed sequence, orphan links, unit memberships, savings/loan counts and exact Decimal totals, journal line totals and balanced entries. Compare using same consistent snapshot or explicit transaction watermark; do not compare live totals across unrelated times. Hash sorted stable IDs + financial fields excluding account number and expected timestamps; compare full per-member differences if hash mismatch. No financial changes attributable to migration allowed. Example read-only checks after expansion:

```sql
SELECT "tenantId", count(*) AS total,
       count("canonicalAccountNumber") AS numbered
FROM "Member" GROUP BY 1;
SELECT "canonicalAccountNumber", count(*) FROM "Member"
WHERE "canonicalAccountNumber" IS NOT NULL GROUP BY 1 HAVING count(*) &gt; 1;
SELECT m.id FROM "Member" m
LEFT JOIN "MemberNumberRegistry" r ON r.number=m."canonicalAccountNumber"
WHERE m."canonicalAccountNumber" IS NOT NULL
  AND (r.number IS NULL OR r."memberIdSnapshot" &lt;&gt; m.id
       OR r."tenantIdSnapshot" &lt;&gt; m."tenantId");
```

Also anti-join legacy snapshot against alias/reservation, compare prefix to cooperative registry, validate all retired identifiers still reserved, and check counter bounds. Report run ID, commit, tenant, planned/processed/skipped/conflicted counts, checksums, exception IDs, timestamps and approvals. No PII in metrics. Alert on any duplicate/mismatch, allocation errors, lock wait, capacity thresholds, unresolved migration failures. Proposed pilot SLO: 100% successful valid creations excluding legitimate validation failures; p95 allocator overhead &lt;100ms under agreed load, benchmark before committing target. Stop rollout on any financial mismatch, cross-tenant resolution, orphan, unhandled duplicate or failed restore test.

Future bank reconciliation: verify webhook signature and replay window, persist event idempotently before acknowledging, resolve exact `(namespace, VA)` from stored mapping, verify currency/amount and provider transaction ID. Never derive member by slicing VA alone. Unknown/closed/ambiguous VA, amount mismatch or unverified settlement goes to suspense/manual review, no automatic credit. Post existing balanced journal mechanism only under approved allocation policy, atomic with unique provider transaction posting record; repeated or out-of-order events cannot double-credit. Daily three-way reconcile provider transactions vs bank settlement statement vs NexCoop ledger (gross, fees, net, currency, dates, reversals); track unmatched, duplicate, pending, reversed and aged items, finance signs off. Reversals are compensating entries, not edits/deletes. Late payments on retired VA handled by approved policy. Bank outage does not block internal member creation.

## 10. Rollback and recovery

Before allocation: disable flags, revert compatible app release if necessary, leave additive schema. During backfill: stop worker, retain committed registry/alias/counter, resume from checkpoint after fix. Do not decrement counters or delete numbers. Before display cutover: old readers still see original accountNumber for legacy members; new canonical members remain valid. After cutover: turn off canonical display only where legacy projection exists; use alias to display original number for migrated members, keep new members canonical. Prefer application compatibility rollback, not rewriting database identifiers. If exceptional physical restoration of legacy projection is necessary, use approved manifest, tenant write barrier, exact ownership checks and transactional updates; retain canonical registry and all aliases; no reversal for new members without old alias. Never roll back to a binary that can generate unreserved random IDs; use compatibility release or disable creation. Reconcile after rollback and notify affected clients. Once VA issued, disable new issuance but preserve active/retired mappings, webhook processing and reconciliation; bank-coordinated closure only. No blind PITR of production after new transactions: restore isolated, reconcile/replay legitimate post-marker writes under incident command. Backup restore RPO/RTO must be agreed and tested before rollout.

## 11. Acceptance tests (release blocking)

| ID | Scenario | Expected |
|---|---|---|
| A01 | First member in two tenants, leading zeros | Exact 10-digit strings, different codes, stable PK/memberId |
| A02 | 100 concurrent manual creates + approvals + bulk writes in same tenant | All valid requests succeed or documented bounded retry; no duplicate account/memberId; correct quotas and memberships |
| A03 | Concurrent provisioning, multiple tenants | One code per tenant, no duplicate code, no global lock on normal member creation |
| A04 | Abort after counter update / member insert / receipt write | No partial state; no exposed number; retry safe |
| A05 | Lost response, duplicate approval/import replay | Same member/result; no extra allocation or financial posting |
| A06 | Same idempotency key changed payload | 409, no write |
| A07 | Numeric legacy collision, ACC legacy, synthetic legacy | Preserve aliases; skip occupied canonical candidate; no format-based classification |
| A08 | Sequence/code max, zero, overflow, invalid input | Fail closed; no wrap; capacity alert |
| A09 | Tenant slug rename, unit change, inactive/deleted member | Number immutable, tombstones reserved, no reuse |
| A10 | Cross-tenant lookup and crafted tenantId | No data leak; 404/authorization failure |
| A11 | Backfill crash/restart and concurrent creation | Exactly one mapping per member, no missed rows, counters consistent |
| A12 | Import matched member, TMP activation, RAT publish, Excel apply | Existing numbers preserved; new rows allocated; financial totals unchanged |
| A13 | Web/mobile/profile/search/export/receipt | Leading zeros retained, old references resolve, no bank label on internal number |
| A14 | 4/5-digit prefixes, 14/15/16 length, provider-assigned, invalid template | Only approved profiles compose; no implicit padding; bank-returned value validated |
| A15 | Profile rotation, late payment, duplicate provider callback | Old mapping retained; one journal posting; suspense when policy requires |
| A16 | Rollback before/after cutover, after VA issuance | No lost mapping or financial data; compatible readers; issuance stops independently |
| A17 | Restore rehearsal, snapshot reconciliation | Zero unexplained differences; signed evidence |

Use real PostgreSQL integration tests (not mocked allocator), separate connections/processes and barriers for concurrency; property tests for format and bounds; migration tests from actual previous schema; end-to-end web/mobile and bank sandbox contract tests. CI guard forbids production member create/upsert outside approved service except explicit migration/fixture allowlist. Test all writer paths individually and mixed. Load test at expected peak and 2x peak; measure lock wait and import transaction duration. No bank production test without authorization.

## 12. Delivery plan and signoff

| Work package | Owner role | Dependency / done |
|---|---|---|
| P0 Audit and decisions | CTO/backend + product | Full consumer manifest, tenant semantics, capacity, deployed branch, external contracts approved |
| P1 Schema + allocator | Backend/DBA | Additive migration, constraints, counters, idempotency, concurrency tests |
| P2 Writer conversion | Backend | Six confirmed runtime paths + any audit discoveries, seed/scripts, memberId race fixed |
| P3 Reader compatibility | Web/mobile/backend | API types, legacy resolution, displays, exports, tests and docs |
| P4 Backfill and operations | DBA/SRE/QA | Dry-run, restore drill, pilot, reconciliation, rollback drill, staged rollout |
| P5 Bank adapter | Backend/finance/compliance | Bank contract signed, sandbox UAT, settlement/reversal controls, separate go-live approval |

Suggested sequence P0 → P1 → P2/P3 → P4; P5 may design in parallel but cannot activate before written bank confirmation. Estimates deliberately not committed without team capacity and data volume. Release gate: product approves numbering policy and lifetime capacity; engineering approves exhaustive audit and concurrency design; DBA/SRE approves migration/restore; QA signs acceptance; finance confirms zero ledger differences; compliance/bank approve VA only. Explicit open decisions: treatment of trial/demo tenants, lifetime 999 cooperative cap and future scheme version, external legacy retention, member transfer policy, bank length/prefix/namespace/settlement, VA purpose and payment allocation. Default choices in this PRD are proposals, not investor or bank approvals.

## 13. Sources and limitations

- Investor discussion 28 November 2026, requirements supplied in request (3+7 digits, 4–5 prefix, proposed 16-digit VA). No bank specification supplied or assumed.
- [Pinned repository tree](https://github.com/PTIJK/siskop_v3/tree/6cbbe2549402234b7ffe9cd49b6749beb9bc6e1f); [generator](https://github.com/PTIJK/siskop_v3/blob/main/apps/backend/src/lib/id-generator.ts); [schema](https://github.com/PTIJK/siskop_v3/blob/main/apps/backend/prisma/schema.prisma). Writer and consumer evidence above from GitHub read-only file retrieval and code search. Search results are not proof of absence; full checkout audit is mandatory.
- [PostgreSQL UPDATE documentation](https://www.postgresql.org/docs/current/sql-update.html) for atomic update/returning pattern. SQL and models in this PRD are proposed implementation specifications, not executed or tested migrations. Verify deployed PostgreSQL/Prisma versions and actual quota/transaction implementation.
