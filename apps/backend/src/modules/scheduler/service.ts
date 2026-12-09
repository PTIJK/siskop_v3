import type {
  AuditLogPurgeResult,
  BillingJobsResult,
  AuditThresholdCheckResult,
  ChargeGenerationResult,
  DailySchedulerResult,
  SavingInterestAccrualResult
} from "@siskop/types";
import { recalculateAllKOL } from "../../lib/kol.js";
import { checkAuditThreshold } from "../config/audit-threshold.js";
import { purgeStaleAuditLogs } from "../audit-log/service.js";
import { runDailySavingInterestAccrual } from "../savings/daily-interest.js";
import { runDailyChargeGeneration } from "../market/charge-generator.js";
import { runBillingJobs } from "../billing/jobs.js";
import { redactExpiredPayoutApprovals } from "../financial-approval/service.js";
import { redactExpiredRegistrations } from "../platform/registration-privacy.js";

/**
 * The one daily "system date tick" for every date-driven calculation that
 * isn't triggered by a user action: savings interest accrual, loan
 * KOL/overdue reclassification, the modal-disetor audit reminder
 * (auditThreshold — unrelated to the AuditLog activity trail despite the
 * name; see modules/config/audit-threshold.ts), and the AuditLog 90-day
 * retention purge (auditLogPurge). Each job is isolated so one failing
 * doesn't block the other — a thrown error here is reported as `failed` on
 * that job's result, never surfaced as an uncaught rejection to the caller.
 * The HTTP adapter returns 503 for partial failures so Cloud Scheduler can
 * retry the unfinished work.
 */
export async function runDailyScheduler(asOf: Date = new Date()): Promise<DailySchedulerResult> {
  const [savingsInterest, loanKol, auditThreshold, auditLogPurge, chargeGeneration, billing, payoutApprovalRedaction, registrationRedaction] = await Promise.all([
    runDailySavingInterestAccrual(asOf).catch((err: unknown) => {
      console.error("Daily savings interest accrual failed", err);
      return { checked: 0, posted: 0, skipped: 0, failed: 1 } satisfies SavingInterestAccrualResult;
    }),
    recalculateAllKOL().catch((err: unknown) => {
      console.error("Daily loan KOL recalculation failed", err);
      return { checked: 0, failed: 1 };
    }),
    checkAuditThreshold(asOf).catch((err: unknown) => {
      console.error("Daily audit threshold check failed", err);
      return { checked: 0, notified: 0, failed: 1 } satisfies AuditThresholdCheckResult;
    }),
    purgeStaleAuditLogs(asOf).catch((err: unknown) => {
      console.error("Daily audit log purge failed", err);
      return { deleted: 0, failed: 1 } satisfies AuditLogPurgeResult;
    }),
    runDailyChargeGeneration(asOf).catch((err: unknown) => {
      console.error("Daily charge generation failed", err);
      return { checked: 0, created: 0, skipped: 0, failed: 1 } satisfies ChargeGenerationResult;
    }),
    runBillingJobs(asOf).catch((err: unknown) => {
      console.error("Daily billing jobs failed", err);
      const failed = { checked: 0, failed: 1 };
      return {
        renewals: { ...failed, created: 0 },
        notices: { ...failed, sent: 0 },
        pastDue: { ...failed, marked: 0 },
        purge: { ...failed, deleted: 0 }
      } satisfies BillingJobsResult;
    }),
    redactExpiredPayoutApprovals(asOf).catch(() => {
      console.error("Daily payout approval redaction failed");
      return { redacted: 0, failed: 1 };
    }),
    redactExpiredRegistrations(asOf).catch(() => {
      console.error("Daily registration data redaction failed");
      return { redacted: 0, failed: 1 };
    })
  ]);

  return { date: asOf.toISOString(), savingsInterest, loanKol, auditThreshold, auditLogPurge, chargeGeneration, billing, payoutApprovalRedaction, registrationRedaction };
}
