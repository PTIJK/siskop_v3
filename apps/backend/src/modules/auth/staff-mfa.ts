import { ErrorCode, type AuthClaims } from "@siskop/types";
import { AppError } from "../../lib/errors.js";

export function staffMfaEnabled(): boolean {
  return process.env.STAFF_MFA_REQUIRED === "true";
}

export function assertStaffMfa(
  role: AuthClaims["role"],
  permissions: AuthClaims["permissions"],
  firebaseMfa?: boolean
): void {
  if (!staffMfaEnabled() || firebaseMfa === true) return;
  const managesAccess = [permissions.users, permissions.roles, permissions.config].some(
    (actions) => actions?.create || actions?.update || actions?.delete
  );
  if (role === "super_admin" || role === "tenant_admin" || managesAccess) assertAuthenticatorVerified(firebaseMfa);
}

export function assertAuthenticatorVerified(firebaseMfa?: boolean): void {
  if (staffMfaEnabled() && firebaseMfa !== true) {
    throw new AppError(ErrorCode.MFA_REQUIRED, "Verifikasi dua langkah diperlukan. Masuk melalui NexCoop dengan aplikasi autentikator.");
  }
}
