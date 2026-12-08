import { db } from "../../lib/db.js";

const RETENTION_MS = 30 * 86_400_000;

/**
 * UU PDP retention: 30 days after a rejection, or after an approved tenant is removed,
 * the applicant's personal data is blanked. The decision itself stays.
 */
export async function redactExpiredRegistrations(asOf: Date): Promise<{ redacted: number; failed: number }> {
  const cutoff = new Date(asOf.getTime() - RETENTION_MS);
  const { count } = await db.registrationApplication.updateMany({
    where: {
      AND: [
        { OR: [{ status: "REJECTED", decidedAt: { lte: cutoff } }, { tenantRemovedAt: { lte: cutoff } }] },
        { OR: [{ adminName: { not: null } }, { adminEmail: { not: null } }, { adminNikSealed: { not: null } }] }
      ]
    },
    data: { adminName: null, adminEmail: null, adminNikSealed: null }
  });
  return { redacted: count, failed: 0 };
}
