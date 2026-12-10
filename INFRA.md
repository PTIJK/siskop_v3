# INFRA.md — NexCoop sign-in and cooperative access

**Infrastructure handoff complete.** The styling release needs no repository configuration change. All work stayed local. Production access and deployment remain manual operator actions.

## Configuration and evidence

Central Hosting and the tenant web server already serve `apps/frontend/dist`. The sign-in page uses the existing workspace context, tenant-discovery setting and server access decision. A preselected destination still goes through server validation. The styling needs no new environment variable, rewrite, identity-provider setting, API or database migration. The member link still opens the existing member app. [Hosting configuration](firebase.json) · [Tenant web server](infra/tenant-web/server.mjs) · [Sign-in page](apps/frontend/src/features/onboarding/pages/AuthPage.tsx) · [Access service](apps/backend/src/modules/tenant-access/service.ts)

Frontend reported passing `pnpm --filter @siskop/frontend lint` and `pnpm --filter @siskop/frontend build` with this checkout’s compiled shared types. Component renders checked the final heading and conditional koperasi guidance. The parent verified the stacked phone and two-column desktop layouts in headless Chrome using synthetic data at 320, 360 and 1280 CSS pixels, including keyboard selection and denied access. [Frontend handoff](FRONTEND.md) · [Local browser artifacts](/private/tmp/nexcoop-access-review)

## Manual rollout

1. Prepare a release diff containing only the reviewed sign-in changes. Several affected files also contain ongoing work, so review individual hunks. Record the current release commit and Build ID before rollout.
2. Wait for `CI / verify` on the release PR. **Merging to `main` starts the production pipeline automatically.** The authorized operator owns that merge and monitors the build through completion. [Release runbook](infra/firebase/CONTINUOUS-DEPLOYMENT.md)
3. Match the new commit and Build ID in `/release.json` on central Hosting, tenant App Hosting and the test tenant. Smoke-check `/login` on central and tenant hosts with approved test data. Confirm the central multiple-koperasi guidance appears when discovery is enabled and skips a preselected destination, and that the tenant page shows its resolved koperasi name.

## Manual rollback

If sign-in controls become unreachable, guidance identifies the wrong koperasi, or the release markers disagree, record the affected host and Build ID. For a partial rollout, check the failed build step and all three markers before another release. For a UI regression, prepare a PR that reverts only the released feature hunks. Run CI, then have the operator release the revert and repeat the marker and sign-in checks using the revert commit. This UI rollback requires no data restore or migration reversal. [Release recovery procedure](infra/firebase/CONTINUOUS-DEPLOYMENT.md)

## Outstanding coverage

Live identity exchange, database-backed membership and handoff redemption, and spoken screen-reader output remain unverified. These checks are outside the agreed styling gate. Production rollout and rollback were documented only.
