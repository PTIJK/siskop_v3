import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { verifyPassword } from "../../lib/password.js";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { MemberAuthClaims, MemberProfile } from "@siskop/types";
import { db } from "../../lib/db.js";
import { unauthorized, notFound, validationError, conflict } from "../../lib/errors.js";
import { signMemberAccessToken } from "../../middleware/member-auth.js";
import { escapeHtml, resendConfiguration, sendResendEmail } from "../onboarding/resend.js";
import { centralUrl } from "../tenant-access/config.js";
import { slugFromHost } from "../auth/tenant-host.js";
import { assertTenantFeature } from "../../lib/pricing/entitlements.js";

const BCRYPT_ROUNDS = 10;

type Session = { accessToken: string; refreshToken: string; member: MemberProfile };
type RefreshedSession = { accessToken: string; refreshToken: string };

function secret(name: "JWT_SECRET" | "JWT_REFRESH_SECRET"): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

/** `DDMMYYYY` from the member's own birthDate — UTC parts, since Prisma stores date-only values at UTC midnight. */
export function defaultPasswordFromBirthDate(birthDate: Date): string {
  const day = String(birthDate.getUTCDate()).padStart(2, "0");
  const month = String(birthDate.getUTCMonth() + 1).padStart(2, "0");
  const year = String(birthDate.getUTCFullYear());
  return `${day}${month}${year}`;
}

function toProfile(member: { id: string; memberId: string; accountNumber: string; canonicalAccountNumber?: string | null; fullName: string; mustChangePassword: boolean }): MemberProfile {
  return {
    id: member.id,
    memberId: member.memberId,
    accountNumber: member.accountNumber,
    canonicalAccountNumber: member.canonicalAccountNumber ?? null,
    accountNumberVersion: member.accountNumber === member.canonicalAccountNumber ? "V1" : "LEGACY",
    fullName: member.fullName,
    mustChangePassword: member.mustChangePassword
  };
}

function issue(claims: MemberAuthClaims): { accessToken: string; refreshToken: string } {
  return {
    accessToken: signMemberAccessToken(claims, secret("JWT_SECRET"), process.env.JWT_EXPIRES_IN ?? "15m"),
    refreshToken: jwt.sign(
      { memberId: claims.memberId, tenantId: claims.tenantId, typ: "member_refresh", initialPassword: claims.initialPassword },
      secret("JWT_REFRESH_SECRET"),
      { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? "7d" } as jwt.SignOptions
    )
  };
}

/** Called only after credential verification and host-bound handoff redemption. */
export function memberSessionFor(member: MemberProfile & { tenantId: string; portalPasswordExpiresAt: Date | null }): Session {
  return { ...issue({ memberId: member.id, tenantId: member.tenantId, role: "member",
    initialPassword: member.portalPasswordExpiresAt ? true : undefined }), member: toProfile(member) };
}

/**
 * Staff-invoked, not member-invoked: there is no member self-registration.
 * Idempotent, so the same action serves as both first activation and a
 * "forgot password" reset — always resets back to the birthdate default.
 */
export async function activatePortalAccess(
  tenantId: string,
  memberId: string
): Promise<{ defaultPassword: string }> {
  const member = await db.member.findFirst({ where: { id: memberId, tenantId } });
  if (!member) throw notFound("Anggota tidak ditemukan");

  if (member.identityUnverified || !member.birthDate) throw validationError("Verifikasi identitas anggota sebelum mengaktifkan portal.");
  const defaultPassword = defaultPasswordFromBirthDate(member.birthDate);
  const passwordHash = await bcrypt.hash(defaultPassword, BCRYPT_ROUNDS);

  await db.member.update({
    where: { id: memberId, tenantId },
    data: { passwordHash, mustChangePassword: true, portalPasswordExpiresAt: null }
  });

  return { defaultPassword };
}

export async function emailInitialMemberPassword(tenantId: string, memberId: string, email: string) {
  const member = await db.member.findFirst({ where: { id: memberId, tenantId, isActive: true } });
  if (!member) throw notFound("Anggota tidak ditemukan");
  if (member.identityUnverified || !member.nik) throw validationError("Verifikasi identitas anggota sebelum mengaktifkan portal.");
  if (member.passwordHash && (!member.portalPasswordExpiresAt || member.portalPasswordExpiresAt > new Date()))
    throw conflict("Akun anggota sudah aktif atau kata sandi awal masih berlaku.");
  await assertTenantFeature(tenantId, "member_portal");
  const config = resendConfiguration();
  if (!config) throw conflict("Email aktivasi belum tersedia.");

  const password = randomBytes(18).toString("base64url");
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60_000);
  const { count } = await db.member.updateMany({
    where: { id: memberId, tenantId, isActive: true, identityUnverified: false, nik: member.nik, passwordHash: member.passwordHash },
    data: { passwordHash, portalPasswordExpiresAt: expiresAt, mustChangePassword: true }
  });
  if (count !== 1) throw conflict("Akses anggota berubah. Muat ulang dan coba lagi.");
  const link = centralUrl("/anggota/login");
  const text = `Buka ${link} dan masuk dengan NIK Anda serta kata sandi awal berikut.\n\nKata sandi awal: ${password}\n\nGanti kata sandi dalam 24 jam.`;
  try {
    await sendResendEmail({ from: config.from, to: [email], subject: "Kata sandi awal anggota NexKop", text,
      html: `<p><a href="${escapeHtml(link)}">Masuk ke portal anggota NexKop</a></p><p>Gunakan NIK Anda dan kata sandi awal <strong>${escapeHtml(password)}</strong>.</p><p>Ganti kata sandi dalam 24 jam.</p>`, tags: [{ name: "purpose", value: "member-activation" }] },
      `member-activation/${memberId}/${expiresAt.getTime()}`, config.apiKey);
  } catch {
    await db.member.updateMany({
      where: { id: memberId, tenantId, passwordHash },
      data: { passwordHash: member.passwordHash, portalPasswordExpiresAt: member.portalPasswordExpiresAt,
        mustChangePassword: member.mustChangePassword }
    });
    throw conflict("Email aktivasi belum berhasil dikirim. Coba lagi.");
  }
}

export async function loginMember(host: string | undefined, nik: string, password: string, expectedTenantId?: string): Promise<Session> {
  const slug = slugFromHost(host);
  if (!slug && !expectedTenantId) {
    throw validationError("Cooperative not identified — use your cooperative's subdomain");
  }

  const tenant = await db.tenant.findUnique({ where: expectedTenantId ? { id: expectedTenantId } : { slug: slug! } });
  if (!tenant || !tenant.isActive) throw unauthorized("Cooperative not found or inactive");

  const member = await db.member.findUnique({ where: { tenantId_nik: { tenantId: tenant.id, nik } } });

  // Hash a throwaway when the member is absent, or portal access was never
  // activated, so the response time does not reveal which case applies.
  const hash = member?.passwordHash ?? "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva";
  const ok = await verifyPassword(password, hash);

  if (!member || !ok || !member.isActive || !member.passwordHash ||
      (member.portalPasswordExpiresAt && member.portalPasswordExpiresAt <= new Date())) throw unauthorized();
  // After the password check, so a wrong password never reveals the package.
  await assertTenantFeature(tenant.id, "member_portal");

  await db.member.update({ where: { id: member.id, tenantId: member.tenantId }, data: { lastLoginAt: new Date() } });

  return memberSessionFor({ ...toProfile(member), tenantId: member.tenantId, portalPasswordExpiresAt: member.portalPasswordExpiresAt });
}

export async function refreshMemberSession(token: string, expectedTenantId?: string): Promise<RefreshedSession> {
  let payload: unknown;
  try {
    payload = jwt.verify(token, secret("JWT_REFRESH_SECRET"));
  } catch {
    throw unauthorized("Invalid or expired refresh token");
  }

  const parsed = z
    .object({ memberId: z.string().min(1), tenantId: z.string().min(1), typ: z.literal("member_refresh"), initialPassword: z.literal(true).optional() })
    .safeParse(payload);
  if (!parsed.success) throw unauthorized("Invalid or expired refresh token");
  if (expectedTenantId && expectedTenantId !== parsed.data.tenantId) throw unauthorized("Refresh token belongs to another workspace");

  const member = await db.member.findUnique({ where: { id: parsed.data.memberId, tenantId: parsed.data.tenantId } });
  if (!member || !member.isActive || !member.passwordHash ||
      (member.portalPasswordExpiresAt && member.portalPasswordExpiresAt <= new Date())) throw unauthorized("Invalid or expired refresh token");

  const tenant = await db.tenant.findUnique({ where: { id: member.tenantId } });
  if (!tenant?.isActive) throw unauthorized("Invalid or expired refresh token");
  await assertTenantFeature(tenant.id, "member_portal");

  if (Boolean(member.portalPasswordExpiresAt) !== Boolean(parsed.data.initialPassword))
    throw unauthorized("Invalid or expired refresh token");
  return issue({ memberId: member.id, tenantId: member.tenantId, role: "member", initialPassword: parsed.data.initialPassword });
}

export async function getMemberProfile(memberId: string, tenantId: string): Promise<MemberProfile> {
  const member = await db.member.findFirst({ where: { id: memberId, tenantId } });
  if (!member) throw unauthorized();
  return toProfile(member);
}

export async function changeMemberPassword(
  memberId: string,
  tenantId: string,
  currentPassword: string,
  newPassword: string
): Promise<RefreshedSession> {
  const member = await db.member.findFirst({ where: { id: memberId, tenantId } });
  if (!member || !member.passwordHash || (member.portalPasswordExpiresAt && member.portalPasswordExpiresAt <= new Date())) throw unauthorized();

  const ok = await verifyPassword(currentPassword, member.passwordHash);
  // A wrong form value must not trigger the client's 401 refresh/logout flow.
  if (!ok) throw validationError("Kata sandi saat ini salah. Masukkan kata sandi yang digunakan untuk masuk.");

  if (newPassword === currentPassword || Buffer.byteLength(newPassword) > 72)
    throw validationError("Kata sandi baru harus berbeda dan maksimal 72 byte.");
  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  const { count } = await db.member.updateMany({
    where: { id: memberId, tenantId, passwordHash: member.passwordHash,
      OR: [{ portalPasswordExpiresAt: null }, { portalPasswordExpiresAt: { gt: new Date() } }] },
    data: { passwordHash, mustChangePassword: false, portalPasswordExpiresAt: null }
  });
  if (count !== 1) throw conflict("Kata sandi sudah berubah atau kedaluwarsa. Silakan masuk kembali.");
  return issue({ memberId, tenantId, role: "member" });
}
