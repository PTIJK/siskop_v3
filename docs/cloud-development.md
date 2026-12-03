# NexCoop cloud development and QA

Use a private Codex Cloud environment for coding and browser QA when the Mac is offline. The app, PostgreSQL and Firebase Auth emulator run together on the cloud computer. This is a disposable development session, not a public staging deployment or an always-on website.

## Create the environment

In ChatGPT/Codex, open **Settings → Codex Cloud → Environments → Create environment**. Select `PTIJK/siskop_v3`, keep **Who can use → Only me**, and request this setup:

> Prepare this repository for development and UI QA using docs/cloud-development.md. Install Node.js 22, pnpm 11.19.0, PostgreSQL 17 server/client and firebase-tools 15.12.0. Use only synthetic fixtures, local PostgreSQL and the demo Firebase Auth emulator. Run the install and verification commands below, record the startup instructions as the environment Start skill, then show the setup report before publishing. Do not deploy, merge, copy local credentials, or connect to the live database.

The current environment builder can install the dependencies and record an Install script and Start skill. Install PostgreSQL from the distribution's package repositories when version 17 is available, or the official PostgreSQL package repository. A root-run environment needs the `postgres` OS user and `runuser`; the runner starts only PostgreSQL under that user. Set `SISKOP_TEST_POSTGRES_BIN` to the PostgreSQL 17 bin directory if `pg_config` selects another version.

Allow package registries and the specific download hosts needed during installation. Prisma uses `binaries.prisma.sh`; Firebase CLI may need its emulator downloads from `storage.googleapis.com`. Browser/Computer Use already supplies a browser; Playwright is not required for manual UI QA. PDF tests additionally require Puppeteer's Chrome and its Linux system libraries.

Do not supply production `DATABASE_URL`, Firebase credentials, Google ADC, gateway keys, email credentials, payment keys or a production VPN connection. The runner creates its own database URL and signing keys and drops inherited application settings.

## Install script

Run from the repository root after installing the tools above:

```sh
PUPPETEER_SKIP_DOWNLOAD=true pnpm install --frozen-lockfile
pnpm --filter @siskop/types build
pnpm --filter @siskop/backend db:generate
node --test scripts/cloud-qa.test.mjs
pnpm cloud:test
```

`cloud:test` creates and migrates a fresh loopback-only PostgreSQL cluster. By default it checks workspace setup, trial access, onboarding Excel import and first-transaction account mapping. Pass backend test paths to run another scope:

```sh
pnpm cloud:test tests/registration.test.ts tests/trial-purge.test.ts
```

Every invocation owns a separate database, so destructive tests never use the UI session's data. To run PDF tests first install the browser with `pnpm --filter @siskop/backend exec puppeteer browsers install chrome` and its required OS libraries. The default smoke scope does not cover PDF generation.

## Start skill / startup instructions

Run from the repository root in a long-lived terminal:

```sh
pnpm cloud:dev
```

Wait for `Cloud QA ready`. The runner starts:

| Service | Address |
| --- | --- |
| Staff / onboarding | `http://localhost:3000` |
| Member application | `http://localhost:3002/anggota/login` |
| API health | `http://127.0.0.1:3001/health` |
| Firebase Auth emulator | `127.0.0.1:9109` |
| PostgreSQL | A new random port on `127.0.0.1` |

Open these URLs with Browser Use on the **same cloud computer**. They are not public URLs and cannot be opened from the Mac to reach the cloud session. Keep the terminal session running while testing. Existing services on ports 3000, 3001, 3002 or 9109 cause startup to fail instead of silently selecting another app.

The terminal prints the private temporary path to `accounts.json`, which contains generated test-only passwords. Read it locally when signing in; do not commit it or paste its contents into reports. The fixtures are:

| Email | Initial state |
| --- | --- |
| `owner@cloud-qa.example.test` | Platform administrator |
| `paid@cloud-qa.example.test` | Enterprise workspace, starting at capital setup |
| `trial@cloud-qa.example.test` | Approved Free trial; 72 hours from fixture approval |
| `trial-pending@cloud-qa.example.test` | Awaiting platform approval |

Use `/login` with email and password. The seed uses the existing tenant provisioning and pricing helpers. It deliberately creates no members, balances or financial transactions. Paid activation is a fixture for testing workspace access; the actual registration/checkout page retains the email billing placeholder. Email delivery and real payment-provider requests are disabled. Google sign-in, production Firebase permissions and real payment confirmation are not validated by the emulator.

### Manual flow checks

1. Register a new Free trial and confirm that workspace access waits for platform approval. Approve it as the owner and check the 3-day countdown.
2. Register with a paid package and check that checkout shows the billing email placeholder rather than pretending payment succeeded.
3. Sign in as the seeded paid user. Check initial unit choice, informational capital, deferred savings/loans, standard COA, calendar entitlement, team quota and Data Anda.
4. Sign in as the seeded approved trial. Check the one-user limit, default Sunday closure and automatic team skip when full.
5. Test Data Anda with new data and Excel. Invalid rows must block confirmation; valid rows must not be imported before confirmation.
6. Refresh and sign out/in during setup; the same workspace and progress must remain. After completion, check the first transaction's account mappings and balanced journal.
7. Treat `COA Findings` as a separate accounting review. Passing setup and one deposit does not establish that interest accrual, loan amortization, historical reports or year-end close are correct.

Ctrl+C stops only services started by this runner and its PostgreSQL cluster. Each new run starts with fresh synthetic data. Dev-session files remain under the printed `nexcoop-cloud-*` directory for diagnostics; test-session files are removed after the test command. They are outside Git. Do not use this environment for real member data.

## Save and continue without the laptop

Review the environment report, save its configuration and publish it. Select the published environment when assigning coding/QA work to Dot. Verify that the task says **Cloud** and that its own browser can open the app before turning off the Mac. Existing local chats do not move to the cloud just because an environment was created.

Cloud tasks get repository code from GitHub. Uncommitted Mac changes and attached local files are not automatically included. Push the intended branch before relying on cloud QA of those changes; do not merge to `main` just to transfer work, because that triggers the live release. Commit important cloud edits or retain the existing cloud task; disposable QA data is not a backup.

Official guides: [Cloud environments](https://learn.chatgpt.com/docs/environments/cloud-environments) and [Dot computers and apps](https://learn.chatgpt.com/docs/dots/computers-and-apps).
