import { ErrorCode, type AuthClaims } from "@siskop/types";
import { db } from "../../lib/db.js";
import { AppError } from "../../lib/errors.js";

export async function staffMfaEnabled(): Promise<boolean> {
  const policy = await db.platformSecuritySetting.findUnique({
    where: { id: "singleton" }, select: { staffMfaRequired: true }
  });
  return policy?.staffMfaRequired ?? (process.env.STAFF_MFA_REQUIRED === "true");
}

export async function assertStaffMfa(
  role: AuthClaims["role"],
  permissions: AuthClaims["permissions"],
  firebaseMfa?: boolean
): Promise<void> {
  if (firebaseMfa === true) return;
  const managesAccess = [permissions.users, permissions.roles, permissions.config].some(
    (actions) => actions?.create || actions?.update || actions?.delete
  );
  if (role === "super_admin" || role === "tenant_admin" || managesAccess) await assertAuthenticatorVerified(firebaseMfa);
}

export async function assertAuthenticatorVerified(firebaseMfa?: boolean): Promise<void> {
  if (firebaseMfa !== true && await staffMfaEnabled()) {
    throw new AppError(ErrorCode.MFA_REQUIRED, "Verifikasi dua langkah diperlukan. Masuk melalui NexCoop dengan aplikasi autentikator.");
  }
}
