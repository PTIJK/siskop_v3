# SISKOP (NexCoop) — Current Database Schema & Access Model

> **Source of truth**: `apps/backend/prisma/schema.prisma` (PostgreSQL, **77 models**, **40 enums**).
> **Companion doc**: `docs/ARCHITECTURE-CURRENT.md`.

---

## 1. Core Design Rules

- **Multi-Tenant Isolation**: Every tenant-owned table carries `tenantId` (indexed and scoped by middleware/Prisma context). Platform-wide tables (pricing catalog, global identities, referral partners) sit outside tenant scope.
- **Exact Money Precision**: All monetary amounts use PostgreSQL `DECIMAL(15, 2)` (`Prisma.Decimal`) — never floating-point numbers.
- **KSU (Multi-Unit) Derivation**: Multi-unit cooperatives are derived from `CooperativeUnit` (`isActive = true AND isHidden = false`, count > 1), not a separate enum.
- **Immutable Financial Ledger**: Every balance-changing event (deposit, withdrawal, loan disbursement/payment, POS sale, market collection, expense, year-end close) writes a balanced `JournalEntry` + `JournalLine` pair inside a single `db.$transaction(...)`.
- **Idempotency**: Financial mutations and payment webhooks deduplicate via `IdempotencyKey` and `WebhookEvent (provider, eventId)`.

---

## 2. High-Level Entity Relationships

```mermaid
erDiagram
  Tenant ||--o{ CooperativeUnit : "has units"
  Tenant ||--o{ User : "has staff"
  Tenant ||--o{ Member : "has members"
  Tenant ||--o| TenantSubscription : "subscribes"
  Tenant ||--o{ Account : "chart of accounts"
  Tenant ||--o{ JournalEntry : "double-entry ledger"

  Member ||--o{ Saving : "holds"
  SavingConfig ||--o{ Saving : "configures"
  Saving ||--o{ SavingTransaction : "records"

  Member ||--o{ Loan : "borrows"
  LoanConfig ||--o{ Loan : "configures"
  Loan ||--o{ LoanInstallment : "schedule"
  Loan ||--o{ LoanPayment : "repayments"

  CooperativeUnit ||--o{ Product : "toko catalog"
  CooperativeUnit ||--o{ POSSale : "pos sales"
  Tenant ||--o{ Market : "pasar"
  Market ||--o{ Stall : "stalls"
  Stall ||--o{ StallContract : "contracts"
  StallContract ||--o{ Charge : "levies"
```

---

## 3. Domain Model Map (All 77 Models)

### A. Tenancy, Units & Configuration
- `Tenant`, `TenantSlugReservation`, `TenantSlugChange`, `TenantHoliday`, `WhitelabelConfig`
- `CooperativeUnit` (`type`: `KSP | KONSUMEN | PRODUSEN | JASA | PEMASARAN`, `isActive`, `isHidden`)
- `UnitMembership` (links `Member` ↔ `CooperativeUnit`)
- `Notification`, `NotificationRead`, `TenantNotification`, `TenantNotificationRead`

### B. Auth, Identity & RBAC
- `Role` (JSON module permissions), `User`, `UserUnit` (per-user unit access scoping)
- `AccountIdentity`, `IdentitySession`, `TenantLoginAttempt`, `MembershipInvitation`, `IdentityProvisioning`
- `MemberLoginSession`, `MemberLoginGrant`, `MemberLoginAttempt` (member mobile/portal auth)

### C. Members, Savings & Loans (Core KSP)
- `Member` (`@@unique([tenantId, nik])`, `memberId`, `accountNumber`), `MemberRegistrationRequest` (QR self-registration)
- `SavingConfig`, `Saving`, `SavingTransaction`
- `LoanConfig`, `Loan`, `LoanInstallment`, `LoanPayment`, `LoanPaymentAllocation`

### D. KSU — Konsumen / Toko & PPOB
- `Product`, `StockMovement`
- `POSSale`, `POSSaleLine`, `MemberCreditRepayment`
- `PPOBTransaction`

### E. Koperasi Pasar (Market & Collections)
- `Market`, `Stall`, `StallContract`, `LevyRate`
- `CollectorAssignment`, `CollectionBatch`, `Charge`, `ChargePayment`

### F. Double-Entry Accounting & Regulatory Reporting
- `Account` (Chart of Accounts), `AccountMapping` (auto-posting rules for savings/loans/toko/pasar)
- `JournalEntry`, `JournalLine`
- `ModalSendiriAdjustment`, `FiscalYearClose`, `ShuDistributionConfig`, `CalkNarrative`

### G. Platform Pricing, Billing, Onboarding & Referrals
- `SubscriptionPackage`, `Feature`, `PackageFeature`, `VolumeAddon`, `SupportPlan`, `PricingSetting`, `PricingVersion`, `PricingAuditLog`
- `TenantSubscription`, `PaymentGatewayConfig`, `Invoice`, `Payment`, `WebhookEvent`
- `OnboardingOrder`, `RegistrationEmail`, `CheckoutAttempt`
- `ReferralPartner`, `TenantReferral`, `ReferralCommission`, `ReferralPayout`

### H. Migration, Audit & Observability
- `ExcelImportDraft`, `ExcelImportReceipt`
- `KopkarRatPublication`, `KopkarRatMemberCorrection`, `KopkarRatFinancialCorrection`
- `AuditLog`, `IdempotencyKey`, `RequestMetricHourly`

---

## 4. Least-Privilege PostgreSQL Role Matrix

Never run `siskop-api` as `postgres` or a schema-owning superuser. Split PostgreSQL access into **3 roles**:

| Role | Used By | Allowed Privileges | Explicitly Denied |
| --- | --- | --- | --- |
| `siskop_app` | `siskop-api` runtime (`DATABASE_URL`) | `CONNECT`, `USAGE` on `public`, `SELECT / INSERT / UPDATE / DELETE` on tables, `USAGE / SELECT` on sequences | `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `CREATE / ALTER / DROP / TRUNCATE` on schema/tables |
| `siskop_migrator` | CI/CD (`prisma migrate deploy`) | Schema & table owner (`CREATE / ALTER / DROP` in `public`) | Never mounted into the running `siskop-api` container |
| `siskop_backup` | Automated `pg_dump` / BI read-only | `CONNECT`, `USAGE`, `SELECT` on tables/sequences | All writes (`INSERT / UPDATE / DELETE / DDL`) |

### Optional Extra Hardening for Financial Tables
To make the financial ledger and audit trail tamper-resistant even if an application credential is compromised, revoke `UPDATE` and `DELETE` from `siskop_app` on append-only tables:

```sql
REVOKE UPDATE, DELETE ON "AuditLog", "JournalLine", "WebhookEvent" FROM siskop_app;
```

*(Note: `JournalEntry` status transitions such as `DRAFT -> POSTED` or reversals require `UPDATE` on `JournalEntry`, while `JournalLine` and `AuditLog` can stay strictly append-only.)*
