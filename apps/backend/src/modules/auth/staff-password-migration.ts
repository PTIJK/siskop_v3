import { createHash } from "node:crypto";
import { z } from "zod";
import type { Permissions } from "@siskop/types";
import { deriveUserRole } from "../../lib/user-mapper.js";
import { requiresStaffMfa } from "./staff-mfa.js";
import { db } from "../../lib/db.js";
import { conflict, unauthorized } from "../../lib/errors.js";
import { verifyFirebaseIdentity } from "../onboarding/firebase.js";
import { finishTotpEnrollment, startTotpEnrollment, totpCode } from "./local-totp.js";
import { createRecoveryCodes, existingStaffPasswordSchema, hashMigratedStaffPassword, staffLocalPasswordEnabled, staffLocalTotpEnabled } from "./staff-password-activation.js";

function migrationRoster() {
  return (process.env.STAFF_PASSWORD_MIGRATION_UIDS ?? "").split(",").map(uid => uid.trim()).filter(Boolean);
}

export function staffPasswordMigrationEnabled() {
  return Boolean(staffLocalPasswordEnabled() && process.env.STAFF_PASSWORD_MIGRATION_API_KEY &&
    (process.env.NODE_ENV !== "production" || migrationRoster().length > 0));
}

const inputSchema = z.object({
  idToken: z.string().min(1).max(10000),
  password: existingStaffPasswordSchema,
  enrollment: z.object({ challenge: z.string().max(160), code: totpCode }).strict().optional()
}).strict();

const verifiedPasswordResponse = z.object({
  localId: z.string().optional(),
  email: z.string().email().optional(),
  idToken: z.string().optional(),
  mfaPendingCredential: z.string().min(1).optional()
});

async function assertExistingPassword(identity: Awaited<ReturnType<typeof verifyFirebaseIdentity>>, password: string) {
  const url = new URL("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword");
  url.searchParams.set("key", process.env.STAFF_PASSWORD_MIGRATION_API_KEY!);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: identity.email, password, returnSecureToken: true }),
    redirect: "error",
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw unauthorized("Kata sandi lama belum dapat diverifikasi.");
  const checked = verifiedPasswordResponse.safeParse(await response.json());
  if (!checked.success) throw unauthorized("Kata sandi lama belum dapat diverifikasi.");
  const { localId, email, idToken, mfaPendingCredential } = checked.data;
  if ((localId !== undefined && localId !== identity.uid) || (email !== undefined && email.toLowerCase() !== identity.email))
    throw unauthorized("Identitas akun tidak cocok.");
  // With MFA, the ID token from the existing sign-in proves the second factor.
  if (mfaPendingCredential && identity.firebaseMfa) return;
  if (mfaPendingCredential || localId !== identity.uid || !idToken)
    throw unauthorized("Verifikasi akun lama belum selesai.");
}

export async function migrateStaffPassword(input: unknown) {
  if (!staffPasswordMigrationEnabled()) throw unauthorized();
  const { idToken, password, enrollment } = inputSchema.parse(input);
  const identity = await verifyFirebaseIdentity(idToken);
  if (identity.provider !== "password") throw unauthorized();
  if (process.env.NODE_ENV === "production" && !migrationRoster().includes(identity.uid))
    return { next: "legacy_login" as const };

  const eligible = { isActive: true, authProvider: "password",
    email: { equals: identity.email, mode: "insensitive" as const },
    OR: [{ isPlatformAdmin: true }, { tenant: { isActive: true } }] };
  const account = await db.accountIdentity.findFirst({
    where: { firebaseUid: identity.uid, isActive: true, localPasswordHash: null, user: { is: eligible } },
    select: { id: true, localEmail: true, user: { select: {
      roleId: true, isPlatformAdmin: true, role: { select: { name: true, permissions: true } }
    } } }
  });
  if (!account?.user || (account.localEmail !== null && account.localEmail !== identity.email))
    return { next: "legacy_login" as const };
  await assertExistingPassword(identity, password);
  const requiresTotp = identity.firebaseMfa || await requiresStaffMfa(deriveUserRole(account.user), account.user.role.permissions as unknown as Permissions);
  const binding = "staff-migration:" + createHash("sha256").update(idToken).update("\0").update(password).digest("hex");
  if (requiresTotp && !staffLocalTotpEnabled()) throw conflict("Verifikasi dua langkah NexKop belum tersedia.");
  if (requiresTotp && !enrollment) {
    return { next: "setup_authenticator" as const, enrollment: startTotpEnrollment(account.id, identity.email, binding) };
  }
  const totp = enrollment && requiresTotp ? finishTotpEnrollment(account.id, binding, enrollment.challenge, enrollment.code) : undefined;
  const recovery = totp ? createRecoveryCodes() : undefined;
  const hash = await hashMigratedStaffPassword(password);
  const now = new Date();
  const { count } = await db.accountIdentity.updateMany({
    where: { id: account.id, firebaseUid: identity.uid, isActive: true, localPasswordHash: null,
      OR: [{ localEmail: null }, { localEmail: identity.email }],
      user: { is: { ...eligible, roleId: account.user.roleId, isPlatformAdmin: account.user.isPlatformAdmin } } },
    data: { localEmail: identity.email, localEmailVerifiedAt: identity.emailVerified ? now : null,
      localPasswordHash: hash, localPasswordChangedAt: now, ...totp,
      ...(recovery ? { localTotpRecoveryHashes: recovery.hashes } : {}) }
  });
  if (count !== 1) throw conflict("Akun berubah. Silakan masuk kembali.");
  return { recoveryCodes: recovery?.codes ?? [], proof: {
    uid: identity.uid, authTime: Math.floor(now.getTime() / 1000),
    firebaseMfa: Boolean(totp), localPasswordVersion: now
  } };
}
