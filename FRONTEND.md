# NexCoop sign-in and cooperative access

**Frontend handoff complete.** The sign-in page now uses **Masuk ke NexCoop**, with context and controls side by side on desktop and stacked on phones. Registration resume keeps **Lanjutkan pendaftaran**.

## User flow

- **Central staff sign-in.** When cooperative selection is enabled, the page explains “Jika Anda memiliki akses ke beberapa koperasi, pilih koperasi yang ingin Anda buka setelah masuk.” A link specifying both the tenant and membership skips this cue because the service checks that destination directly. The picker appears when the service returns a choice. Denied access gives the user a next step, “Hubungi pengelola koperasi,” followed by **Keluar**. [Sign-in page](apps/frontend/src/features/onboarding/pages/AuthPage.tsx) · [Access decisions](apps/backend/src/modules/tenant-access/service.ts)
- **Workspace, registration and recovery.** Workspace sign-in names the resolved koperasi. Registration links identify the account to use, while resume takes precedence and explains how to view status and billing. Password recovery focuses an empty email field and gives the same conditional confirmation for an accepted request and an unknown account. [Sign-in page](apps/frontend/src/features/onboarding/pages/AuthPage.tsx) · [Reset request](apps/frontend/src/features/onboarding/firebase.ts)
- **Selection and handoff.** Koperasi names, addresses and roles wrap in the picker. Selection failures appear inside the dialog. Cancelling central selection signs out, while cancelling a workspace switch keeps the current workspace. A failed compatibility handoff offers **Kembali ke halaman masuk**. Legacy login uses the resolved workspace slug when available. [Picker](apps/frontend/src/features/tenant-access/TenantPickerDialog.tsx) · [Handoff](apps/frontend/src/features/tenant-access/HandoffPage.tsx) · [Legacy login](apps/frontend/src/pages/LoginPage.tsx)
- **Components needing no edits.** The invitation already asks for the verified recipient email checked by the server. The member destination owns member authentication, checkout owns billing status, and the server-rendered handoff already links back to sign-in. [Invitation checks](apps/backend/src/modules/tenant-access/invitations.ts) · [Routes](apps/frontend/src/features/onboarding/routes.tsx) · [Server handoff](apps/backend/src/modules/tenant-access/handoff-html.ts)

## Verification

- Frontend lint and production build passed after the final edits with `pnpm --filter @siskop/frontend lint` and `pnpm --filter @siskop/frontend build`. The build used this checkout’s compiled shared types. The installed dependency link was temporarily redirected and then restored.
- Eight local renders of the sign-in component verified the heading and guidance for central access enabled and disabled, workspace, member, resume, complete and partial destination parameters, and registration return. These checks used simulated configuration and routing.
- The earlier component walkthrough passed for direct entry, checkout, denied access, configuration and sign-in retries, password recovery, picker search and pagination, both cancellation contexts, invitation copy, legacy entry and failed handoff.
- The parent verified the running interface in headless Chrome at 320, 360 and 1280 CSS pixels using synthetic data, including keyboard radio selection and denied access. The final checkout restores the desktop grid above 700 px. [Browser evidence](/private/tmp/nexcoop-access-review) · [Layout rules](apps/frontend/src/features/onboarding/login.css)

## Coverage gaps

The final heading and guidance were checked by component rendering. Browser screenshots come from the parent’s walkthrough. Live identity exchange, database-backed membership and handoff redemption, and spoken screen-reader output remain unverified and are outside the agreed styling gate. Production access and deployment remain manual.
