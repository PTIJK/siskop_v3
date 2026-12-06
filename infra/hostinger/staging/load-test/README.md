# Hostinger staging capacity checks

Target: 13 cooperatives, 500 registered members and 10 registered staff each.
The separate 8,000-member fixture remains present for comparison. All identities,
financial entries and passwords are synthetic. The load scripts cannot target
production domains; operator scripts validate the pinned Hostinger destination.

On 2026-12-06 the external public-route test passed at 39 busy staff and 260 busy
members for 15 minutes: 77,962 requests, zero failures, member read p95 287 ms,
staff read p95 515 ms and financial write p95 317 ms. Sessions renewed normally.
The 65-staff/650-member step completed every request but exceeded the 1-second
read p95 target. These are active concurrent workloads, not registered-account
limits. Staff pause 1–3 seconds between actions; members pause 2–5 seconds.

The current VPS is Rp280,000/month (Rp3,360,000/year at the same rate). At 13
active customers its VPS-only allocation is about Rp21,538/cooperative/month.
This excludes domains, off-host backup storage, email, support and development.

## Operator sequence

1. Start `session.py` and keep its input open. It holds the maintenance lock,
   blocks application mail and pauses staging backup/daily timers for at most
   55 minutes. Never run a generator after its lease expires.
2. Prepare synthetic sessions with `prepare.py`, `prepare_members.py` and
   `prepare_cooperatives.py`. Existing populated fixtures are reused.
3. Capture `inspect_fixture.py before` for the large fixture and each cooperative
   (`SISKOP_LOAD_TEST_COOP=01` through `13`). Do not overwrite a baseline mid-test.
4. For an external run, use the existing infra operator Python/PyNaCl environment
   to run `configure_cloud.py`. This requires explicit permission to export
   synthetic credentials. It creates only `hostinger-capacity-test`, restricted
   to `bugfix/hostinger-capacity`; no infrastructure secrets are exported.
5. The isolated workflow runs on changes to its workflow file on that branch.
   A prior Actions run can also be rerun after provisioning fresh fixtures and a
   fresh mail guard. The runner checks the staging release and guard deadline,
   synchronizes measurement after login warmup and publishes sanitized JSON only.
6. Download the result artifact, then run `configure_cloud.py remove`. Verify
   every final fixture with `inspect_fixture.py after` and reconcile acknowledged
   writes with committed transactions and journal lines.
7. Collect/disable `instrument.py`, finish the guard, verify native backup/daily/
   health jobs and restore mail. If renewing a guard, `mail_backstop.py on` keeps
   mail blocked between leases; `off` requires an active HTTP 503 mail block.
   `finish` removes that extra rule only after the guard releases its lock and
   the ordinary mail configuration has been restored.

The uploader currently rejects individual encrypted backup objects over 128 MiB.
Uploads are full hourly copies retained locally for two days. Identity documents
were not included; repair the upload/archive strategy before sizing real document
storage. OCR, PDF bursts, bulk imports and backup overlap were not load-tested.
