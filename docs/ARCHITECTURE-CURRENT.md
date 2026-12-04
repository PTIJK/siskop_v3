# SISKOP (NexCoop) — Current Architecture & Infrastructure

> **Audience**: Engineering & Ops onboarding / handover.
> **Scope**: High-level system design, low-level backend & frontend implementation, and production/staging infrastructure (public hostnames & flows; no secrets or raw IPs).

---

## 1. High-Level Overview

SISKOP (branded **NexCoop**) is a multi-tenant cooperative (*koperasi*) core banking, accounting, and operations platform built as a **pnpm + Turborepo** monorepo:

| Workspace | Stack | Purpose |
| --- | --- | --- |
| `apps/backend` | Node.js, Express, TypeScript, Prisma, PostgreSQL | REST API, double-entry accounting, multi-tenant isolation, scheduled jobs, Excel/RAT migration |
| `apps/frontend` | React 18, Vite, Tailwind CSS, shadcn/ui, TanStack Query, Zustand | Central marketing/onboarding site, Platform Admin console, and tenant web app |
| `apps/mobile` | React Native / Expo | Member & field-collector mobile application |
| `packages/types` | TypeScript | Shared API contracts, enums, permissions, and domain helpers (`isMultiUnit`, etc.) |
| `packages/eslint-config` | ESLint | Shared lint rules across workspaces |
| `infra/` | Cloud Build, Firebase Hosting, Cloud Run, Docker, Caddy/Nginx | Deployment pipelines, gateways, and Contabo runtime |

---

## 2. Infrastructure & Deployment Topology

SISKOP uses a **hybrid cloud + VPS** topology: static marketing & SPA assets live on **Firebase Hosting** and **Cloud Run**, while stateful API & PostgreSQL workloads run on **Contabo** behind TLS reverse proxies.

```mermaid
flowchart LR
  User["Browser / Mobile App"] -->|"Central: siskop-d0f8c.web.app"| FH["Firebase Hosting\n(Landing + Onboarding)"]
  User -->|"Tenant: &lt;slug&gt;.koperasi.inovasijayakarsa.id"| TW["Cloud Run: tenant-web\n(SPA + /api proxy)"]
  FH -->|"/api/*"| CG["Cloud Run: central-gateway"]
  CG -->|"HTTPS :18443"| Proxy["Contabo Reverse Proxy\n(siskop-api.inovasijayakarsa.id)"]
  TW -->|"HTTPS :18443"| Proxy
  CS["Google Cloud Scheduler"] -->|"POST /api/scheduler/*\n(x-scheduler-token)"| Proxy
  Proxy --> API["Docker: siskop-api\n(Express + Prisma)"]
  API --> DB[("Docker: siskop-postgres\n(PostgreSQL)")]
```

### Release & Smoke Verification (`infra/firebase/release.py`)
1. **Build & Deploy**: Cloud Build builds frontend static assets (`vite build` + prerendered landing page via `vite-plugins/seo.ts`), deploys Firebase Hosting, updates `tenant-web` / `central-gateway`, and rolls the `siskop-api` Docker image on Contabo.
2. **Coordinated Verification**: `release.py` checks `/release.json` on Firebase Hosting, `TENANT_ORIGIN`, and the wildcard tenant origin, then verifies `GET /api/workspace` against `RELEASE_TENANT_SMOKE_SLUG` before unpausing Cloud Scheduler jobs.

---

## 3. Low-Level Backend Architecture (`apps/backend`)

### Core Patterns
- **Modular Monolith (`src/modules/*`)**: 33 domain modules (`auth`, `tenants`, `tenant-access`, `tenant-domains`, `onboarding`, `members`, `savings`, `loans`, `collections`, `market`, `konsumen`, `ksu`, `expenses`, `journal`, `reports`, `dashboard`, `migration`, `pricing`, `pricing-admin`, `billing`, `referrals`, `platform`, `platform-dashboard`, `scheduler`, `notifications`, `audit-log`, etc.).
- **Multi-Tenancy**: Every tenant-owned table carries `tenantId`. Tenant scope is enforced at the query/middleware layer, with explicit `withoutTenantScope(...)` only for cross-tenant platform or auth-lookup operations.
- **Money & Accounting Precision**: All monetary values use `Prisma.Decimal` (`Decimal(15, 2)`) — never JS floats. Financial mutations (deposits, withdrawals, loan disbursements, repayments, POS sales, expenses, year-end closing) post balanced double-entry `Journal` + `JournalEntry` rows inside `db.$transaction(...)`.
- **KSU (Multi-Unit) Rule**: A cooperative is multi-unit (`isMultiUnit`) when it has **2 or more active, non-hidden `CooperativeUnit` rows** (`isActive && !isHidden`) — never a separate enum type.

### Key Backend Flows
- **Auth & Session**: Short-lived JWT access token + `HttpOnly; Secure; SameSite=Lax` refresh cookie (`POST /api/auth/refresh`).
- **Tenant Subdomain Handoff (`tenant-access`)**: Central `/login` authenticates the user and issues a short-lived handoff code to redirect cleanly into `<slug>.koperasi.inovasijayakarsa.id/auth/callback`.
- **Onboarding & ODS Verification (`onboarding`)**: Supports self-registration with package pricing snapshots, invoice generation, referral attribution, and optional cooperative NIK verification against Kemenkop ODS.
- **Excel / Kopkar RAT Migration (`migration`)**: Parses uploaded Excel workbooks into `ExcelImportDraft` / `KopkarRatSourceArchive` (cached in-memory per workbook), auto-fills missing member identities, combines stacked loan slots (`Pembiayaan 1 + 2`), and generates monthly `LoanInstallment` schedules.

---

## 4. Low-Level Frontend Architecture (`apps/frontend`)

### Rendering, Routing & Theme
- **Zero-Flash Boot**:
  - `public/theme-init.js` runs synchronously in `<head>` (allowed by CSP `script-src 'self'`). Marketing/auth routes (`/`, `/login`, `/register`, `/checkout`, `/mitra`) stay light; app routes apply `.dark` if selected.
  - Off `/`, `data-boot` hides the prerendered landing HTML in `#root` until `main.tsx` mounts.
  - `App.tsx` enables `BrowserRouter` `future={{ v7_startTransition: true }}` so the current view stays visible while the next lazy route chunk loads.
- **Shell & Setup Gate (`AppLayout.tsx`, `Sidebar.tsx`)**:
  - Tenant admins with incomplete onboarding (`setupStep: "CAPITAL" | "SAVINGS" | "LOANS"`) are gated to `/dashboard`, where `SetupTimeline.tsx` renders a 3-step vertical timeline with inline `<Dialog>` configuration forms.
  - Platform Admins (`super_admin`) are confined to `/platform/*` with an always-expanded sidebar and a Dashboard split into **Bisnis & Pertumbuhan** and **IT & Performa Sistem**.

### API Client & State (`src/api/client.ts`)
- **In-Memory Access Token**: Stored in Zustand (`stores/auth.ts`, never `localStorage`).
- **Pre-Refresh + Backoff/Jitter**: On reload (when `user` is cached but in-memory `token` is `null`), `withAuthRetry` refreshes once before firing queries. `refreshAccessToken()` uses a **4s timeout**, up to **3 attempts** with **exponential backoff + jitter** on network drops, and fails fast on `401`/`403`. Normal `envelope()` requests enforce a **15s `AbortController` timeout**.
- **Smooth Lists**: `MembersPage`, `SavingsPage`, and `LoansDashboardPage` use `placeholderData: keepPreviousData` so pagination/filtering never collapses tables to skeletons.
