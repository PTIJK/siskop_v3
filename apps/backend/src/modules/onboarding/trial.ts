export const TRIAL_MS = 72 * 60 * 60 * 1000;
export const TRIAL_PAYMENT_GRACE_MS = 48 * 60 * 60 * 1000;

export function trialAccess(tenant: {
  trialRequestedAt: Date | null;
  trialApprovedAt: Date | null;
  trialEndsAt: Date | null;
}, now = new Date()): "LEGACY" | "PENDING_APPROVAL" | "ACTIVE" | "PAYMENT_ONLY" {
  if (!tenant.trialRequestedAt) return "LEGACY";
  if (!tenant.trialApprovedAt || !tenant.trialEndsAt) return "PENDING_APPROVAL";
  return now < tenant.trialEndsAt ? "ACTIVE" : "PAYMENT_ONLY";
}
