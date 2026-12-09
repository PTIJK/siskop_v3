import { stagingLocalIdentityEnabled } from "../onboarding/staging-local.js";
import { ErrorCode, type AuthClaims } from "@siskop/types";
import { db, type TxClient } from "../../lib/db.js";
import { AppError } from "../../lib/errors.js";

export function preservesStaffTotp(isPlatformAdmin: boolean, permissions: AuthClaims["permissions"]): boolean {
  return isPlatformAdmin || permissions.loans?.create === true ||
    [permissions.users, permissions.roles, permissions.config].some(
      (actions) => actions?.create || actions?.update || actions?.delete
    );
}

export function staffMfaRolloutDeferred(): boolean {
  return process.env.SISKOP_HOSTING === "contabo" && process.env.STAFF_MFA_ROLLOUT_ENABLED !== "true";
}

export async function queueOrdinaryStaffTotpCleanup(tx: TxClient) {
  if (staffMfaRolloutDeferred()) return;
  await tx.platformSecuritySetting.updateMany({
    where: { id: "singleton", staffMfaRequired: false },
    data: {
      ordinaryTotpCleanupPending: true, ordinaryTotpCleanupCursor: null,
      ordinaryTotpCleanupRetryNeeded: false, ordinaryTotpCleanupVersion: { increment: 1 }
    }
  });
}

export async function staffMfaPolicy() {
  if (stagingLocalIdentityEnabled() || staffMfaRolloutDeferred()) return null;
  return db.platformSecuritySetting.findUnique({ where: { id: "singleton" } });
}

export function staffMfaDefault() {
  if (stagingLocalIdentityEnabled() || staffMfaRolloutDeferred()) return "optional";
  if (process.env.SISKOP_HOSTING === "contabo") return "ordinary-off";
  return process.env.STAFF_MFA_REQUIRED === "true" ? "required" : "optional";
}

export async function staffMfaEnabled(): Promise<boolean> {
  const policy = await staffMfaPolicy();
  return policy?.staffMfaRequired ?? (staffMfaDefault() === "required");
}

export async function requiresStaffMfa(
  role: AuthClaims["role"],
  permissions: AuthClaims["permissions"],
  localGooglePassword = false
): Promise<boolean> {
  const preservesTotp = preservesStaffTotp(role === "super_admin", permissions);
  if (localGooglePassword && (role === "tenant_admin" || preservesTotp)) return true;
  if (role !== "tenant_admin" && !preservesTotp) return false;
  const policy = await staffMfaPolicy();
  const defaultMode = staffMfaDefault();
  return policy ? preservesTotp || policy.staffMfaRequired
    : defaultMode === "required" || (defaultMode === "ordinary-off" && preservesTotp);
}

export async function assertStaffMfa(
  role: AuthClaims["role"],
  permissions: AuthClaims["permissions"],
  firebaseMfa?: boolean,
  localGooglePassword = false
): Promise<void> {
  if (firebaseMfa !== true && await requiresStaffMfa(role, permissions, localGooglePassword)) throw mfaRequired();
}

export async function assertAuthenticatorVerified(firebaseMfa?: boolean): Promise<void> {
  if (firebaseMfa !== true && ((await staffMfaPolicy()) !== null || staffMfaDefault() !== "optional")) throw mfaRequired();
}

function mfaRequired() {
  return new AppError(ErrorCode.MFA_REQUIRED, "Verifikasi dua langkah diperlukan. Masuk melalui NexCoop dengan aplikasi autentikator.");
}
