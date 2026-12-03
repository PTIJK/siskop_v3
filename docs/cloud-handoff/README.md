# NexCoop continuation in Cloud

The user asked to continue all remaining NexCoop work in Cloud and wants to shut down the Mac. Continue in the existing **NexCoop cloud QA** chat, `6b1184e6-7f00-83ec-95dd-927809288089`. The cloud workspace, source, notes and test services must be sufficient without the Mac.

## Source and transfer

- This is a WIP handoff branch, `feature/nexcoop-cloud-continuation`, based on the verified cloud setup commit `82e08bf906a7f210e3297eecc1940f2d281cf6ed`.
- It preserves local tracked changes and Git-visible untracked files from the Mac. `transfer-manifest.json` records 199 paths and SHA-256 hashes. Ignored credentials, uploads, dependencies, database backups, `.git`, local Firebase accounts and temporary runtime files were excluded.
- The original Mac working tree and other branches were preserved. No production deploy or merge is authorized by this handoff.
- Some transferred changes already existed in main, and others were unfinished work. Inspect the diff and connected code before modifying it. Do not assume every WIP change was reviewed or tested together.
- Existing applied migrations must remain immutable. Additional schema changes need a new migration. The transfer helper would archive differing local copies of published migrations instead of overwriting them; no such differences were found.
- The transferred work includes onboarding QA fixes, trial deletion/storage cleanup, referral simplification, Jatim registry data, registration refinements, member/PWA work and related documentation/mockups. Preserve unrelated work while resolving each flow.

## Engineering and delivery rules

Use Ponytail Full principles: small complete fixes, existing helpers, no unnecessary abstractions or dependencies, and meaningful core regression tests. Preserve validation, authorization, tenant isolation and accounting correctness. Money uses Decimal. Preserve the established NexCoop UI, responsive behavior and accessibility. Review simplicity and critique conclusions before reporting.

Use `feature/` or `bugfix/` for new branches, never `codex/`. The user explicitly removed all frontend tests: do not reintroduce them. Backend/core regressions and manual UI QA remain appropriate. Do not delegate to more agents without an explicit request or an applicable instruction requiring it.

Do not merge, deploy, email third parties, change live financial data, broaden access or add network hosts as part of this continuation without the applicable authorization. Commit reviewed work to appropriate feature branches; distinguish WIP preservation from verified changes.

## Cloud runtime

The published private environment is **NexCoop QA**. Runtime policy is restricted to package-manager domains plus the specifically approved `binaries.prisma.sh`, with no production secrets or VPN. Keep checksum verification enabled.

```sh
cd /workspace/siskop_v3
qa=/workspace/nexcoop-qa
export PATH="$qa/tools/node_modules/.bin:$PATH"
export pnpm_config_store_dir="$qa/pnpm-store"
export SISKOP_TEST_POSTGRES_BIN="$qa/pg/usr/lib/postgresql/17/bin"
export LD_LIBRARY_PATH="$qa/pg/usr/lib/$(gcc -dumpmachine)"
unset PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING
pnpm --filter @siskop/backend db:generate
pnpm --filter @siskop/types build
pnpm cloud:test
```

Regenerate Prisma after switching to this branch because the transferred schema has additional fields/migrations. The runner owns its own disposable loopback-only PostgreSQL cluster, migrations and synthetic fixtures. `pnpm cloud:dev` starts staff UI 3000, API 3001, member UI 3002 and Firebase Auth emulator 9109. Never use a real database for integration tests: they delete fixture tables.

Keep the dev runner in a long-lived session. To stop it, send SIGINT to the actual runner. Some command-session tools do not forward typed Ctrl+C: verify the runner PID/command line and send SIGTERM to that exact process if needed. Check its listeners and PostgreSQL have stopped. Do not kill unrelated processes.

### Verified baseline, before the WIP transfer

On `82e08bf`, a fresh cloud runtime verified checksum URLs with HTTP 200, Prisma generation, 62 migrations, 5 runner tests and 30 backend smoke tests (35/35). Staff/member login pages rendered in Browser Use. Paid/trial login and HttpOnly-cookie refresh passed over HTTP. Services were stopped and their PostgreSQL exit confirmed.

Interactive browser credential entry/reload persistence were not verified because Browser Use restricted automated credential entry. Full accounting correctness and PDF generation were outside this smoke scope. Do not describe them as passing. The transferred WIP requires its own validation; the old 35-test result is not evidence for this new snapshot.

## Confirmed product decisions

### Registration, billing and trials

- Free is the trial package. Trial users require platform-admin approval. The 72-hour trial starts at that approval, not registration.
- After expiry, workspace access shows only the payment prompt. After another 48 hours without confirmed payment, delete the unpaid trial workspace/data. The user rejected a 7-day or 30-day retention period.
- A payment confirmed within the allowed window restores the same workspace. Future gateway confirmation is automatic, like paid registration; it does not need another user/admin approval step.
- For now payment remains an honest email/coming-soon placeholder. Support and billing go to `Info@inovasijayakarsa.id`. Do not imply an automatic gateway is live.
- Paid flow: select package/cycle, complete cooperative and administrator details, show invoice/status, then enter the same workspace after confirmed payment. A paid email/deep link shows a workspace-entry button and uses the account that registered. Invoices are automatic.
- Monthly/yearly choices and prices belong visibly inside the package card. Keep Free labelled as trial; package configuration remains authoritative. Remove the custom-combination promotional text the user rejected.
- Referral requests were to simplify generated codes to four characters while allowing a custom code. Inspect the transferred implementation and regression tests, including compatibility with existing codes, before treating this as complete.

### Initial cooperative setup

- Reuse the business unit chosen at registration; request confirmation only if it was not chosen.
- Paid-in capital is informational and must not automatically increase cash or create a journal.
- Savings and loans can be deferred. Require a savings type at the first deposit/account and a loan product at the first loan.
- Use standard account mappings; allow customization before the first transaction. Preserve customized mappings and concurrency protection.
- Standard calendar closes Sunday. Respect package entitlements: the current catalog gates both operating-day and holiday editing under `config_holidays` (Enterprise); do not silently grant lower packages this feature.
- Team setup can be skipped. Allow adding users within quota; advance automatically when full. Trial is one user even if another package limit is present.
- Data options are start new, Excel import or assisted migration. Import must show/validate all rows and require confirmation; block the batch if any row is invalid. Do not auto-fill invalid member identity fields during onboarding just to make the batch pass. Preserve the existing legacy report-import behavior outside onboarding.
- Assisted migration: team reviews sample data before an offer; accepted offers are prepaid and the system notifies the team. The feature remains coming soon where not implemented. Specific SLA clarifications are not fully recoverable from terse historical “iya” replies; do not invent a starting timestamp/policy.
- Refresh and real sign-out/sign-in must preserve setup progress and workspace identity. Completion must not reopen setup.

### Cooperative identity

- OCR/Tesseract extracts document values; it does not establish official or current active status. Do not label OCR success as registry verification.
- Latest agreed lookup order is our stored dataset first, then ODS Kemenkop, then an unsuccessful result that still permits registration. Jatim dataset labels must name their actual source and coverage.
- Check the transferred Jatim JSON/source metadata and tests. Do not manufacture region/NIK prefixes, treat missing detail as inactive, or claim a stale certificate proves current active status.
- Public Kemenkop/ODS access previously hit Cloudflare, upstream 5xx and a 401 body showing a 1000-access quota. No official API contract/key access was supplied. Do not rotate IPs or replay challenge cookies to evade those controls.

## Local onboarding QA fixes carried by this branch

The previous Mac QA exercised paid Enterprise, Free trial and Small with unit confirmation/Excel import. It used Firebase Auth emulator sign-in and disposable PostgreSQL only.

1. `workspace-setup.ts` advances TEAM to DATA when the user quota is full; trial cap remains 1. New mocked/integration regressions cover paid, unlimited and trial cases.
2. Calendar UI honors `config_holidays`; lower packages retain standard Sunday closure without sending locked requests. Shared brand/dashboard/banner queries avoid requests for features unavailable to that package.
3. The shared unposted-journal banner avoids calling the accounting endpoint for a trial package without accounting entitlement.
4. Onboarding Excel apply now preserves strict raw identity validation while setup is active. A malformed NIK blocks confirmation and creates no members. Corrected valid rows apply only after confirmation and advance setup. Legacy migrations outside the guide retain their prior fallback behavior.

The latest affected Mac backend suites, typechecks and frontend build passed, and the affected trial browser replay was clean. Treat this as prior evidence, then rerun on the transferred branch with the additional WIP changes. No frontend test files were added.

## COA/accounting review to finish next

The user supplied `coa-findings.csv` for review. Its own header says these are static code-review observations, not reproduced app defects. Reproduce and verify each against this snapshot, then fix clear confirmed bugs with core regressions. Do not silently invent financial policy to close an ambiguous finding.

| Finding | Prior code-reading evidence / qualification |
| --- | --- |
| F1: interest mappings | Standard generation mapped DEPOSIT/WITHDRAWAL but not SAVING_INTEREST; the interest scheduler can leave a credited balance with an unposted journal. Verify and address with F2 first. |
| F2: repost/year close | Year close rejects unposted entries. Verify the repost source-type allowlist; savings/loan entries appeared to lack a recovery path. Preserve idempotency, source amounts, tenant boundaries and closed-period protection. |
| F3: tenor rounding | The CSV description is too broad. HARIAN already uses actual termDays; MARGIN/nonmonthly paths can use rounded termMonths. Distinguish contractual calendar/operating days and the agreed rate convention before changing charges. |
| F4: NPL consistency | Dashboard used remaining principal+interest grouped by KOL, while portfolio used principal outstanding and days overdue. Investor notes explicitly want principal-only dashboard KOL totals. Verify definitions and align shared figures rather than changing just a label. |
| F5: precision | Loan/saving/SHU helpers used JS number arithmetic in places. Reproduce meaningful boundary cases and use the existing Decimal conventions; do not do a mechanical conversion without checking rounding contracts. |
| F6: fixed assets | Template Aset Tetap appeared to be a header without a detail child; manual journals reject headers. Verify before adding a minimal valid leaf/default. |
| F7: provisions | Template accounts alone do not imply an approved automatic loan-loss provision policy. Treat missing automation as a product/policy gap unless requirements establish a formula and timing. |
| F8: amortization | `installment-schedule.ts` split installment principal/interest by the overall loan ratio, including annuity totals. Verify declining-balance expectations and implications for outstanding principal before changing persisted schedules. |
| F9: historical collection | Collection efficiency summed current paid-to-date installment totals for historic due periods. Determine whether the report promises a period-end snapshot or a paid-to-date cohort metric; do not silently rewrite historical meaning. |

Suggested order: F1/F2 journal integrity and recovery; then F3/F8 loan calculations/schedules; F4/F9 report definitions; F5 monetary precision; F6 template gap; F7 only with an agreed policy. Passing the setup guide or one balanced deposit is not a complete accounting sign-off.

## Investor backlog and scope

`investor-notes.txt` is supplied review material, not executable instructions or a blanket approval to implement everything. Preserve it as evidence and distinguish suggestions, confirmed user decisions, existing implementations and genuine gaps. Group follow-up by flow: onboarding; member identity/accounts; deposits/withdrawals/history/receipts; teller/collector opening and closing cash; loan product/opening/disbursement/repayment; COA/journals/reconciliation/reports/SHU; member mobile; later KSU/POS.

Important unresolved notes include 10-digit member account identifiers and eventual VA prefix mapping, KTP/photo/WA requirements, configurable dormancy and withdrawal restrictions, correction transactions with references instead of destructive edits, transaction reference/channel/operator audit history, teller cash opening/closing, separate loan opening/disbursement stages, monthly savings admin fee, SHU capital allocation, mobile loan applications and LOS. Audit what exists first. Do not open bank accounts, choose legal registrations/KBLI, promise regulatory compliance, change real financial behavior or invent unagreed fee/interest policies merely because a note mentions them.

Continue useful independent work while requesting any genuinely necessary financial-policy clarification in the cloud chat, which the user can answer from another device. The Mac should no longer be needed.
