import { db } from "../../lib/db.js";
import { forbidden } from "../../lib/errors.js";
import { financialApprovalEnabled } from "../financial-approval/service.js";
import { firebaseAuth } from "../onboarding/firebase.js";
import { staffLocalPasswordEnabled, staffLocalTotpEnabled } from "../auth/staff-password-activation.js";

export async function enrolledLoanApprovers(tenantId: string, unitId?: string): Promise<"ready" | "missing" | "unavailable"> {
  const [units, staff] = await Promise.all([
    db.cooperativeUnit.findMany({
      where: { tenantId, isActive: true, ...(unitId ? { id: unitId } : {}) }, select: { id: true }
    }),
    db.user.findMany({
      where: { tenantId, isActive: true, isPlatformAdmin: false },
      select: {
        firebaseUid: true, authProvider: true, identity: { select: { isActive: true, firebaseUid: true,
          localEmailVerifiedAt: true, localPasswordHash: true, localPasswordChangedAt: true, localTemporaryPasswordExpiresAt: true,
          localTotpSecret: true, localTotpLastStep: true } },
        role: { select: { permissions: true } }, unitAssignments: { select: { unitId: true } }
      }
    })
  ]);
  const activeUnits = units.map((unit) => unit.id);
  const enrolledByUnit = new Map(activeUnits.map((id) => [id, new Set<string>()]));
  const verified = new Map<string, boolean>();
  let unavailable = false;
  for (const person of staff) {
    const loans = (person.role?.permissions as { loans?: { create?: boolean; update?: boolean } }).loans;
    const uid = person.identity ? (person.identity.isActive ? person.identity.firebaseUid : null) : person.firebaseUid;
    if (!loans?.create || !loans.update || !uid) continue;
    const assigned = person.unitAssignments.length ? person.unitAssignments.map((unit) => unit.unitId) : activeUnits;
    const eligibleUnits = assigned.filter((id) => enrolledByUnit.has(id));
    if (eligibleUnits.length === 0) continue;

    const local = person.identity;
    if (staffLocalPasswordEnabled() && local?.localPasswordHash && local.localPasswordChangedAt && !local.localTemporaryPasswordExpiresAt &&
        (person.authProvider === "password" || (person.authProvider === "google.com" && local.localEmailVerifiedAt))) {
      verified.set(uid, staffLocalTotpEnabled() && Boolean(local.localTotpSecret) && local.localTotpLastStep !== null);
    } else if (!verified.has(uid)) {
      try {
        const account = await (await firebaseAuth()).getUser(uid);
        verified.set(uid, !account.disabled && Boolean(account.multiFactor?.enrolledFactors.some((factor) => factor.factorId === "totp")));
      } catch (error) {
        unavailable ||= !(typeof error === "object" && error !== null && "code" in error && error.code === "auth/user-not-found");
        verified.set(uid, false);
      }
    }
    if (!verified.get(uid)) continue;
    for (const id of eligibleUnits) {
      const enrolled = enrolledByUnit.get(id)!;
      enrolled.add(uid);
      if (enrolled.size >= 2) return "ready";
    }
  }
  return unavailable ? "unavailable" : "missing";
}

export async function loanDisbursementReadiness(tenantId: string, unitId: string) {
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { trialRequestedAt: true } });
  if (tenant.trialRequestedAt) {
    return { ready: false, approvalRequired: true, reason: "Pencairan belum tersedia untuk trial satu pengguna. Gunakan paket yang mendukung dua petugas terverifikasi." };
  }
  const approvalRequired = financialApprovalEnabled();
  if (!approvalRequired) return { ready: true, approvalRequired };
  const state = await enrolledLoanApprovers(tenantId, unitId);
  if (state === "ready") return { ready: true, approvalRequired };
  return { ready: false, approvalRequired, reason: state === "missing"
    ? "Unit ini memerlukan dua petugas berizin dengan autentikator aktif sebelum pencairan."
    : "Autentikator petugas di unit ini belum dapat diperiksa. Coba lagi." };
}

export async function requireLoanDisbursementReadiness(tenantId: string, unitId: string) {
  const policy = await loanDisbursementReadiness(tenantId, unitId);
  if (!policy.ready) throw forbidden(policy.reason);
  return policy;
}
