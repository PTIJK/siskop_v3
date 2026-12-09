import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { deriveUserRole, staffPermissions } from "../../lib/user-mapper.js";
import { nativeStaffUidPrefix } from "./native-staff-identity.js";
import { preservesStaffTotp, requiresStaffMfa } from "./staff-mfa.js";
import { db } from "../../lib/db.js";
import { verifyPassword } from "../../lib/password.js";
import { importedStaffPasswordPrefix, verifyImportedStaffPassword } from "./imported-staff-password.js";
import { conflict, unauthorized } from "../../lib/errors.js";
import { finishTotpEnrollment, localTotpKey, openTotp, startTotpEnrollment, totpCode, verifyTotp } from "./local-totp.js";

const emailSchema = z.string().trim().email().max(254).transform(email => email.toLowerCase());
export const existingStaffPasswordSchema = z.string().min(1).max(4096)
  .refine(value => !/[\uD800-\uDFFF]/u.test(value));
const passwordSchema = existingStaffPasswordSchema.refine(value => value.length >= 12 && Buffer.byteLength(value) <= 72);
const staff = { is: { isActive: true, authProvider: { in: ["google.com", "password"] } } };
const passwordCost = 12;
const prehashedPasswordPrefix = "bcrypt-sha384:";
const dummyHash = "$2a$12$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";

function staffPasswordDigest(password: string) {
  return createHash("sha384").update("nexkop-staff-password\0").update(password).digest("base64");
}

export async function hashMigratedStaffPassword(password: string) {
  if (Buffer.byteLength(password) <= 72) return bcrypt.hash(password, passwordCost);
  // Prehash long existing passwords so bcrypt can distinguish bytes beyond its input limit.
  return prehashedPasswordPrefix + await bcrypt.hash(staffPasswordDigest(password), passwordCost);
}

async function verifyStaffPassword(password: string, hash: string) {
  if (hash.startsWith(prehashedPasswordPrefix))
    return verifyPassword(staffPasswordDigest(password), hash.slice(prehashedPasswordPrefix.length));
  const valid = await verifyPassword(password, hash);
  return valid && Buffer.byteLength(password) <= 72;
}

export function staffLocalPasswordEnabled() {
  return process.env.SISKOP_HOSTING === "hostinger-production" && process.env.STAFF_LOCAL_PASSWORD_ENABLED === "true";
}
export function staffLocalTotpEnabled() {
  if (!process.env.STAFF_LOCAL_TOTP_KEY) return false;
  localTotpKey();
  return true;
}

const linkedStaff = { isActive: true, user: staff, OR: [
  { localEmailVerifiedAt: { not: null } },
  { user: { is: { isActive: true, authProvider: "password" } } }
] };

const localStaff = { ...linkedStaff, localPasswordHash: { not: null },
  localTemporaryPasswordExpiresAt: null, localPasswordChangedAt: { not: null } } as const;

export async function hasMigratedStaffPassword(uid: string) {
  if (!staffLocalPasswordEnabled()) return false;
  return Boolean(await db.accountIdentity.findFirst({
    where: { firebaseUid: uid, localPasswordHash: { not: null }, localPasswordChangedAt: { not: null },
      NOT: { localPasswordHash: { startsWith: importedStaffPasswordPrefix } },
      user: { is: { authProvider: "password" } } },
    select: { id: true }
  }));
}

export async function authenticateStaffPassword(input: unknown) {
  return authenticateLocalPassword(input, false);
}

export async function authenticatePartnerPassword(input: unknown) {
  return authenticateLocalPassword(input, true);
}

async function authenticateLocalPassword(input: unknown, partnerLogin: boolean) {
  if (!staffLocalPasswordEnabled()) throw unauthorized();
  const { email, password, code, enrollment } = z.object({
    email: emailSchema, password: existingStaffPasswordSchema, code: totpCode.optional(),
    enrollment: enrollmentProof.optional()
  }).strict().parse(input);
  const partners = partnerLogin ? await db.referralPartner.count({
    where: { email: { equals: email, mode: "insensitive" }, status: "ACTIVE" }
  }) : 0;
  const linkedAccount = partnerLogin ? {
    isActive: true,
    OR: [{ user: { is: null } }, { user: staff }],
    ...(partners !== 1 ? { id: "" } : {})
  } : linkedStaff;
  const localAccount = { ...linkedAccount, localPasswordHash: { not: null },
    localTemporaryPasswordExpiresAt: null, localPasswordChangedAt: { not: null } };
  const account = await db.accountIdentity.findFirst({
    where: { ...linkedAccount, localEmail: email },
    select: { id: true, firebaseUid: true, localPasswordHash: true, localPasswordChangedAt: true,
      localTemporaryPasswordExpiresAt: true, localTotpSecret: true, localEmailVerifiedAt: true,
      user: { select: { isPlatformAdmin: true, role: { select: { name: true, permissions: true } } } } }
  });
  const imported = account?.localPasswordHash?.startsWith(importedStaffPasswordPrefix) === true;
  const valid = account && imported
    ? await verifyImportedStaffPassword(account.id, password, account.localPasswordHash!)
    : await verifyStaffPassword(password, account?.localPasswordHash ?? dummyHash);
  if (!valid || !account?.localPasswordHash) throw unauthorized("Email atau kata sandi tidak cocok.");
  if (account.localTemporaryPasswordExpiresAt) {
    if (account.localTemporaryPasswordExpiresAt.getTime() <= Date.now()) throw unauthorized("Kata sandi awal sudah kedaluwarsa.");
    const enrollment = requiresAuthenticator(account.user)
      ? startTotpEnrollment(account.id, email, account.localPasswordHash) : null;
    return { next: "change_password" as const, enrollment };
  }
  if (!account.localPasswordChangedAt) throw unauthorized();
  if (!account.localTotpSecret && account.user && account.localEmailVerifiedAt && account.firebaseUid.startsWith(nativeStaffUidPrefix) &&
      await requiresStaffMfa(deriveUserRole(account.user), staffPermissions(account.user))) {
    if (!enrollment) return { next: "setup_authenticator" as const, enrollment: startTotpEnrollment(account.id, email, account.localPasswordHash) };
    const totp = finishTotpEnrollment(account.id, account.localPasswordHash, enrollment.challenge, enrollment.code);
    const recovery = createRecoveryCodes();
    const updated = await db.accountIdentity.updateMany({
      where: { ...localAccount, id: account.id, localPasswordChangedAt: account.localPasswordChangedAt, localTotpSecret: null },
      data: { ...totp, localTotpRecoveryHashes: recovery.hashes }
    });
    if (updated.count !== 1) throw unauthorized("Akun berubah. Masuk kembali.");
    return { uid: account.firebaseUid, authTime: Math.floor(Date.now() / 1000), firebaseMfa: true,
      localPasswordVersion: account.localPasswordChangedAt, recoveryCodes: recovery.codes };
  }
  if (account.localTotpSecret) {
    if (!code) return { next: "authenticator_code" as const };
    const step = verifyTotp(openTotp(account.localTotpSecret, `staff:${account.id}`), code);
    const updated = await db.accountIdentity.updateMany({
      where: { ...localAccount, id: account.id, localPasswordChangedAt: account.localPasswordChangedAt,
        localTotpSecret: account.localTotpSecret, localTotpLastStep: { lt: step } },
      data: { localTotpLastStep: step }
    });
    if (updated.count !== 1) throw unauthorized("Kode sudah digunakan. Tunggu kode berikutnya.");
  }
  if (imported) {
    const upgraded = await db.accountIdentity.updateMany({
      where: { ...localAccount, id: account.id, localPasswordHash: account.localPasswordHash,
        localPasswordChangedAt: account.localPasswordChangedAt },
      data: { localPasswordHash: await hashMigratedStaffPassword(password) }
    });
    if (upgraded.count !== 1 && !await db.accountIdentity.findFirst({
      where: { ...localAccount, id: account.id, localPasswordChangedAt: account.localPasswordChangedAt,
        localPasswordHash: { not: { startsWith: importedStaffPasswordPrefix } } }, select: { id: true }
    })) throw unauthorized("Kata sandi berubah. Silakan masuk kembali.");
  }
  return { uid: account.firebaseUid, authTime: Math.floor(Date.now() / 1000), firebaseMfa: account.localTotpSecret !== null,
    localPasswordVersion: account.localPasswordChangedAt };
}

export async function assertLocalStaffSession(uid: string, version: Date, verified = false) {
  if (!staffLocalPasswordEnabled() || (verified && !staffLocalTotpEnabled()) || !await db.accountIdentity.findFirst({
    where: { ...localStaff, firebaseUid: uid, localPasswordChangedAt: version,
      ...(verified ? { localTotpSecret: { not: null } } : { localTotpSecret: null }) }, select: { id: true }
  })) throw unauthorized("Sesi berakhir. Silakan masuk kembali.");
}

export async function assertLocalStaffAccess(userId: string, tenantId: string | null, version: number, verified: boolean) {
  if (!staffLocalPasswordEnabled() || (verified && !staffLocalTotpEnabled()) || !await db.accountIdentity.findFirst({
    where: { ...localStaff, localPasswordChangedAt: new Date(version),
      user: { is: { ...staff.is, id: userId, tenantId, ...(tenantId === null ? { isPlatformAdmin: true } : {}) } },
      ...(verified ? { localTotpSecret: { not: null } } : { localTotpSecret: null }) }, select: { id: true }
  })) throw unauthorized("Sesi berakhir. Silakan masuk kembali.");
}

const recoveryDigest = (value: string) => createHash("sha256").update(value.toLowerCase()).digest("hex");
export function createRecoveryCodes() {
  const codes = Array.from({ length: 5 }, () => randomBytes(16).toString("hex"));
  return { codes, hashes: codes.map(recoveryDigest) };
}

const recoveryCredentials = z.object({ email: emailSchema, password: existingStaffPasswordSchema,
  recoveryCode: z.string().trim().regex(/^[a-fA-F0-9]{32}$/) });
const enrollmentProof = z.object({ challenge: z.string().max(160), code: totpCode }).strict();

async function recoverableAccount(email: string, password: string, recoveryCode: string) {
  if (!staffLocalPasswordEnabled() || !staffLocalTotpEnabled()) throw unauthorized();
  const digest = recoveryDigest(recoveryCode);
  const account = await db.accountIdentity.findFirst({ where: { ...localStaff, localEmail: email },
    select: { id: true, localPasswordHash: true, localPasswordChangedAt: true, localTotpRecoveryHashes: true } });
  const valid = await verifyStaffPassword(password, account?.localPasswordHash ?? dummyHash);
  if (!valid || !account?.localPasswordChangedAt || !account.localTotpRecoveryHashes.includes(digest))
    throw unauthorized("Kata sandi atau kode pemulihan tidak valid.");
  const bound = `recovery:${account.localPasswordChangedAt.getTime()}:${digest}`;
  return { id: account.id, version: account.localPasswordChangedAt, digest, bound };
}

export async function beginStaffAuthenticatorRecovery(input: unknown) {
  const { email, password, recoveryCode } = recoveryCredentials.strict().parse(input);
  const account = await recoverableAccount(email, password, recoveryCode);
  return startTotpEnrollment(account.id, email, account.bound);
}

export async function completeStaffAuthenticatorRecovery(input: unknown) {
  const { email, password, recoveryCode, enrollment } = recoveryCredentials.extend({ enrollment: enrollmentProof }).strict().parse(input);
  const account = await recoverableAccount(email, password, recoveryCode);
  const totp = finishTotpEnrollment(account.id, account.bound, enrollment.challenge, enrollment.code);
  const replacement = createRecoveryCodes();
  const { count } = await db.accountIdentity.updateMany({
    where: { ...localStaff, id: account.id, localPasswordChangedAt: account.version,
      localTotpRecoveryHashes: { has: account.digest } },
    data: { ...totp, localTotpRecoveryHashes: replacement.hashes, localPasswordChangedAt: new Date() }
  });
  if (count !== 1) throw unauthorized("Kode pemulihan tidak valid atau sudah dipakai.");
  return { recoveryCodes: replacement.codes };
}

// The caller must deliver this credential privately to the verified mailbox owner.
export async function issueGoogleStaffTemporaryPassword(identityId: string) {
  const password = randomBytes(18).toString("base64url");
  const hash = await bcrypt.hash(password, passwordCost);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60_000);
  const { count } = await db.accountIdentity.updateMany({
    where: { id: identityId, isActive: true, localEmail: { not: null },
      localEmailVerifiedAt: { not: null }, user: { is: { ...staff.is, isPlatformAdmin: false, authProvider: "google.com" } },
      OR: [{ localPasswordHash: null }, { localTemporaryPasswordExpiresAt: { lte: now } }] },
    data: { localPasswordHash: hash, localTemporaryPasswordExpiresAt: expiresAt }
  });
  if (count !== 1) throw conflict("Akun belum siap menerima kata sandi sementara.");
  return { password, expiresAt };
}

export function requiresAuthenticator(user: { isPlatformAdmin: boolean; role: { name: string; permissions: unknown } | null } | null) {
  return user !== null && (deriveUserRole(user) !== "accountant" ||
    preservesStaffTotp(user.isPlatformAdmin, staffPermissions(user)));
}

const temporaryCredentials = z.object({ email: emailSchema, temporaryPassword: z.string().regex(/^[\w-]{24}$/) });

async function temporaryAccount(email: string, password: string) {
  const account = await db.accountIdentity.findFirst({
    where: { localEmail: email, isActive: true, localEmailVerifiedAt: { not: null }, user: staff },
    select: { id: true, firebaseUid: true, localPasswordHash: true, localTemporaryPasswordExpiresAt: true,
      user: { select: { isPlatformAdmin: true, role: { select: { name: true, permissions: true } } } } } });
  const valid = await verifyStaffPassword(password, account?.localPasswordHash ?? dummyHash);
  if (!valid || !account?.localPasswordHash || !account.localTemporaryPasswordExpiresAt ||
      account.localTemporaryPasswordExpiresAt.getTime() <= Date.now()) throw unauthorized("Kata sandi sementara tidak valid atau sudah kedaluwarsa.");
  return { id: account.id, uid: account.firebaseUid, hash: account.localPasswordHash, requiresAuthenticator: requiresAuthenticator(account.user) };
}

export async function enrollStaffAuthenticator(input: unknown) {
  const { email, temporaryPassword } = temporaryCredentials.strict().parse(input);
  const account = await temporaryAccount(email, temporaryPassword);
  return startTotpEnrollment(account.id, email, account.hash);
}

export async function replaceStaffTemporaryPassword(input: unknown) {
  const data = temporaryCredentials.extend({ newPassword: passwordSchema,
    enrollment: enrollmentProof.optional()
  }).strict().refine(value => value.newPassword !== value.temporaryPassword).parse(input);
  const account = await temporaryAccount(data.email, data.temporaryPassword);
  if (account.requiresAuthenticator && !data.enrollment) throw unauthorized("Siapkan autentikator sebelum mengganti kata sandi awal.");
  const totp = data.enrollment ? finishTotpEnrollment(account.id, account.hash, data.enrollment.challenge, data.enrollment.code) : {};
  const recovery = data.enrollment ? createRecoveryCodes() : undefined;

  const hash = await bcrypt.hash(data.newPassword, passwordCost);
  const now = new Date();
  const { count } = await db.accountIdentity.updateMany({
    where: { id: account.id, isActive: true, localEmail: data.email, localEmailVerifiedAt: { not: null },
      localPasswordHash: account.hash, localTemporaryPasswordExpiresAt: { gt: now }, user: staff },
    data: { localPasswordHash: hash, localTemporaryPasswordExpiresAt: null, localPasswordChangedAt: now, ...totp,
      ...(recovery ? { localTotpRecoveryHashes: recovery.hashes } : {}) }
  });
  if (count !== 1) throw unauthorized("Kata sandi sementara tidak valid atau sudah kedaluwarsa.");
  return {
    recoveryCodes: recovery?.codes ?? [],
    proof: { uid: account.uid, authTime: Math.floor(now.getTime() / 1000), firebaseMfa: Boolean(data.enrollment), localPasswordVersion: now }
  };
}
