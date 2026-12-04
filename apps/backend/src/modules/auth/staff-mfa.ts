import { ErrorCode, type AuthClaims } from "@siskop/types";
import { db } from "../../lib/db.js";
import { AppError } from "../../lib/errors.js";

export function preservesStaffTotp(isPlatformAdmin: boolean, permissions: Pick<AuthClaims["permissions"], "loans">): boolean {
  return isPlatformAdmin || permissions.loans?.create === true;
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
  const managesAccess = [permissions.users, permissions.roles, permissions.config].some(
    (actions) => actions?.create || actions?.update || actions?.delete
  );
  const privileged = role === "super_admin" || role === "tenant_admin" || managesAccess;
  if (!privileged && !preservesTotp) return;
  const policy = await staffMfaPolicy();
  if (policy ? preservesTotp || (privileged && policy.staffMfaRequired)
    : privileged && process.env.STAFF_MFA_REQUIRED === "true") throw mfaRequired();
}

export async function assertAuthenticatorVerified(firebaseMfa?: boolean): Promise<void> {
  if (firebaseMfa !== true && await staffMfaEnabled()) throw mfaRequired();
}

function mfaRequired() {
  return new AppError(ErrorCode.MFA_REQUIRED, "Verifikasi dua langkah diperlukan. Masuk melalui NexCoop dengan aplikasi autentikator.");
}
