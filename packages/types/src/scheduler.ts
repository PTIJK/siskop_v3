export interface SavingInterestAccrualResult {
  checked: number;
  posted: number;
  skipped: number;
  failed: number;
}

export interface DailySchedulerResult {
  date: string;
  savingsInterest: SavingInterestAccrualResult;
  loanKol: { checked: number; failed: number };
  auditThreshold: AuditThresholdCheckResult;
  auditLogPurge: AuditLogPurgeResult;
  payoutApprovalRedaction: { redacted: number; failed: number };
  registrationRedaction: { redacted: number; failed: number };
  chargeGeneration: ChargeGenerationResult;
  billing: BillingJobsResult;
}

/** Pricing V2 daily billing tick — see modules/billing/jobs.ts. */
export interface BillingJobsResult {
  renewals: { checked: number; created: number; failed: number };
  notices: { checked: number; sent: number; failed: number };
  pastDue: { checked: number; marked: number; failed: number };
  purge: { checked: number; deleted: number; failed: number };
}

/** Koperasi pasar plan F5 daily generator — see modules/market/charge-generator.ts. */
export interface ChargeGenerationResult {
  checked: number;
  created: number;
  skipped: number;
  failed: number;
}

/** 90-day retention sweep for the user-activity AuditLog — see modules/audit-log/service.ts#purgeStaleAuditLogs. */
export interface AuditLogPurgeResult {
  deleted: number;
  failed: number;
}

/** Daily Permenkop UKM 2/2024 Pasal 12 audit-threshold reminder, judged on ledger Modal Sendiri. */
export interface AuditThresholdCheckResult {
  checked: number;
  notified: number;
  failed: number;
}

export interface SchedulerStatus {
  version: 1;
  revision: string;
  daily: boolean;
  identityRecovery: boolean;
}
