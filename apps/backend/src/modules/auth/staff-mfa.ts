import { ErrorCode, type AuthClaims } from "@siskop/types";
import { db, type TxClient } from "../../lib/db.js";
import { AppError } from "../../lib/errors.js";

export function preservesStaffTotp(isPlatformAdmin: boolean, permissions: AuthClaims["permissions"]): boolean {
  return isPlatformAdmin || permissions.loans?.create === true ||
    [permissions.users, permissions.roles, permissions.config].some(
      (actions) => actions?.create || actions?.update || actions?.delete
    );
}

export async function queueOrdinaryStaffTotpCleanup(tx: TxClient) {
  await tx.platformSecuritySetting.updateMany({
    where: { id: "singleton", staffMfaRequired: false },
    data: {
      ordinaryTotpCleanupPending: true, ordinaryTotpCleanupCursor: null,
      ordinaryTotpCleanupRetryNeeded: false, ordinaryTotpCleanupVersion: { increment: 1 }
    }
  });
}

export function staffMfaPolicy() {
  return db.platformSecuritySetting.findUnique({ where: { id: "singleton" } });
}

export async function staffMfaEnabled(): Promise<boolean> {
  const policy = await staffMfaPolicy();
  return policy?.staffMfaRequired ?? (process.env.STAFF_MFA_REQUIRED === "true");
}

export async function assertStaffMfa(
  role: AuthClaims["role"],
  permissions: AuthClaims["permissions"],
  firebaseMfa?: boolean
): Promise<void> {
  if (firebaseMfa === true) return;
  const preservesTotp = preservesStaffTotp(role === "super_admin", permissions);
  if (role !== "tenant_admin" && !preservesTotp) return;
  const policy = await staffMfaPolicy();
  if (policy ? preservesTotp || policy.staffMfaRequired : process.env.STAFF_MFA_REQUIRED === "true") throw mfaRequired();
}

export async function assertAuthenticatorVerified(firebaseMfa?: boolean): Promise<void> {
  if (firebaseMfa !== true && ((await staffMfaPolicy()) !== null || process.env.STAFF_MFA_REQUIRED === "true")) throw mfaRequired();
}

function mfaRequired() {
  return new AppError(ErrorCode.MFA_REQUIRED, "Verifikasi dua langkah diperlukan. Masuk melalui NexCoop dengan aplikasi autentikator.");
}
