import { db } from "../../lib/db.js";
import { forbidden, unauthorized } from "../../lib/errors.js";
import { trialAccess } from "./trial.js";

export async function assertTrialWorkspaceAccess(tenantId: string): Promise<void> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { trialRequestedAt: true, trialApprovedAt: true, trialEndsAt: true }
  });
  if (!tenant) throw unauthorized("Koperasi tidak ditemukan.");
  const state = trialAccess(tenant);
  if (state === "PENDING_APPROVAL" || state === "PAYMENT_ONLY") {
    throw forbidden("Akses trial terbatas. Buka halaman pembayaran.");
  }
}
