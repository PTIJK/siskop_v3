import { assertStaffMfa, staffMfaEnabled } from "./staff-mfa.js";
import { selectionEnabled } from "../tenant-access/config.js";
import { firebaseUidFor } from "../tenant-access/identity.js";
import bcrypt from "bcryptjs";
import { verifyPassword } from "../../lib/password.js";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import {
  CooperativeType,
  type SessionClaims,
  type LoginResponse,
  type RefreshResponse,
  type User
} from "@siskop/types";
import { db } from "../../lib/db.js";
import { provisionTenantInTx, slugSchema } from "../tenants/provision.js";
import { signAccessToken } from "../../middleware/auth.js";
import { unauthorized, conflict, validationError } from "../../lib/errors.js";
import { deriveUserRole, staffPermissions, toPublicUser, type UserWithRole } from "../../lib/user-mapper.js";
import { withoutTenantScope } from "../../lib/tenant-scope.js";
import { getEffectiveUnitIds } from "../../lib/unit-access.js";
import { assertTenantFeature } from "../../lib/pricing/entitlements.js";
import { recordAudit } from "../audit-log/service.js";

import { assertFirebaseSession } from "../onboarding/firebase.js";
import { assertLocalStaffSession } from "./staff-password-activation.js";

const BCRYPT_ROUNDS = 10;

// The wire types (LoginResponse/RefreshResponse) omit the refresh token — it
// travels only in an httpOnly cookie set by the route layer. Service
// functions still need to hand that token to the route to put in the cookie,
// so they return this superset; routes.ts strips `refreshToken` back out
// before the response body is built.
type Session = LoginResponse & { refreshToken: string };
type RefreshedSession = RefreshResponse & { refreshToken: string };

const registerSchema = z.object({
  tenantName: z.string().min(1),
  slug: slugSchema,
  registrationNo: z.string().min(1),
  address: z.string().min(1),
  type: z.enum(["SYARIAH", "KONVENSIONAL"]),
  adminName: z.string().min(1),
  adminEmail: z.string().email(),
  password: z.string().min(8, "password must be at least 8 characters"),
  firstUnit: z.object({ type: z.nativeEnum(CooperativeType), name: z.string().min(1) })
});

export type RegisterTenantInput = z.input<typeof registerSchema>;

/** Secrets are never defaulted: signing with "" would produce forgeable tokens. */
function secret(name: "JWT_SECRET" | "JWT_REFRESH_SECRET"): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

function issue(claims: SessionClaims, firebaseAuthTime?: number, localPasswordVersion?: Date): { accessToken: string; refreshToken: string } {
  return {
    accessToken: signAccessToken(claims, secret("JWT_SECRET"), process.env.JWT_EXPIRES_IN ?? "15m"),
    // The refresh token carries identity only. Units, role, and permissions are
    // re-derived on every refresh, so a permission change lands within one
    // access-token lifetime instead of persisting for the refresh token's
    // whole validity.
    refreshToken: jwt.sign(
      { userId: claims.userId, tenantId: claims.tenantId, typ: "refresh", ...(!localPasswordVersion && firebaseAuthTime ? { firebaseAuthTime } : {}),
        ...(localPasswordVersion ? { localPasswordVersion: localPasswordVersion.getTime() } : {}), ...(claims.firebaseMfa ? { firebaseMfa: true } : {}) },
      secret("JWT_REFRESH_SECRET"),
      { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? "7d" } as jwt.SignOptions
    )
  };
}

export async function sessionFor(user: UserWithRole, firebaseAuthTime?: number, firebaseMfa?: boolean, localPasswordVersion?: Date): Promise<Session> {
  const role = deriveUserRole(user);
  const permissions = staffPermissions(user);
  await assertStaffMfa(role, permissions, firebaseMfa, localPasswordVersion !== undefined && user.authProvider === "google.com");
  const { tenantId, roleId } = user;
  if (!user.isPlatformAdmin && (!tenantId || !roleId)) throw unauthorized("Account has no workspace");
  const unitIds = !user.isPlatformAdmin && tenantId ? await getEffectiveUnitIds(user.id, tenantId) : [];
  if (!user.isPlatformAdmin && unitIds.length === 0) {
    throw unauthorized("Account is not assigned to any unit");
  }

  if (!user.isPlatformAdmin && tenantId && user.role?.name === "Kolektor") {
    await assertTenantFeature(tenantId, "collector_access");
  }

  const identityClaims = {
    userId: user.id,
    ...(firebaseMfa ? { firebaseMfa: true } : {}),
    ...(localPasswordVersion ? { localPasswordVersion: localPasswordVersion.getTime() } : {}),
    unitIds,
    permissions
  };
  const claims: SessionClaims = tenantId && roleId
    ? { ...identityClaims, role, tenantId, roleId }
    : { ...identityClaims, role: "super_admin", tenantId: null, roleId: null };

  return { ...issue(claims, firebaseAuthTime, localPasswordVersion), user: {
    ...toPublicUser(user), ...(localPasswordVersion && firebaseMfa ? { localAuthenticator: true } : {})
  } };
}

export async function registerTenant(input: RegisterTenantInput): Promise<Session> {
  if (await staffMfaEnabled()) throw validationError("Daftar melalui halaman paket NexCoop.");
  const data = registerSchema.parse(input);
  const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);

  const admin = await db
    .$transaction(async (tx) => {
      // The >=1 unit + seed-role invariants: created inside the same
      // transaction as the tenant, so a failure here leaves no orphan tenant.
      const { tenant, roles } = await provisionTenantInTx(tx, {
        name: data.tenantName,
        slug: data.slug,
        registrationNo: data.registrationNo,
        address: data.address,
        type: data.type,
        firstUnit: data.firstUnit
      });

      const superAdminRole = roles.find((r) => r.name === "Super Admin");
      if (!superAdminRole) throw new Error("Super Admin role was not seeded");

      return tx.user.create({
        data: {
          tenantId: tenant.id,
          roleId: superAdminRole.id,
          email: data.adminEmail,
          name: data.adminName,
          passwordHash
        },
        include: { role: true, unitAssignments: true }
      });
    })
    .catch((err: unknown) => {
      if (isUniqueViolation(err)) {
        throw conflict("A cooperative with that slug, registration number, or admin email already exists");
      }
      throw err;
    });

  return sessionFor(admin);
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as Prisma.PrismaClientKnownRequestError).code === "P2002"
  );
}

/** Only the route layer has req/res, so it threads this down rather than login() reaching for ambient context that doesn't exist yet at this point in the request. */
export interface LoginAuditContext {
  requestId?: string;
  ip?: string | null;
  userAgent?: string | null;
}

export async function login(
  slug: string | null,
  email: string,
  password: string,
  auditContext: LoginAuditContext = {}
): Promise<Session> {
  if (!slug) {
    if (selectionEnabled()) throw validationError("Cooperative not identified — use your cooperative's subdomain");
    const admin = await withoutTenantScope(() => db.user.findFirst({
      where: { ...staffScope(null), isActive: true, identityId: null, firebaseUid: null, authProvider: null,
        email: { equals: email, mode: "insensitive" } },
      include: { role: true, unitAssignments: true }
    }));
    const valid = await verifyPassword(password, admin?.passwordHash ?? "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinva");
    if (!admin?.passwordHash || !valid) throw validationError("Cooperative not identified — use your cooperative's subdomain");
    return sessionFor(admin);
  }

  const tenant = await db.tenant.findUnique({ where: { slug } });
  if (!tenant || !tenant.isActive) throw unauthorized("Cooperative not found or inactive");

  // Keep legacy sign-in scoped to the koperasi identified by the request.
  const user = await db.user.findUnique({
    where: { tenantId_email: { tenantId: tenant.id, email } },
    include: { role: true, unitAssignments: true }
  });

  // Hash a throwaway when the user is absent so the response time does not
  // reveal whether the address exists.
  const hash = user?.passwordHash ?? "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva";
  const ok = await verifyPassword(password, hash);

  const auditActor = {
    tenantId: tenant.id,
    requestId: auditContext.requestId ?? randomUUID(),
    ip: auditContext.ip ?? null,
    userAgent: auditContext.userAgent ?? null
  };

  if (!user || !ok || !user.isActive) {
    // actorUserId is always null here — even for a wrong password on a real
    // account — so nothing about this row (or a reader of it) can be used to
    // enumerate which emails exist in the tenant.
    await db.$transaction((tx) =>
      recordAudit(tx, { action: "auth.login_failed" }, { ...auditActor, actorUserId: null })
    );
    throw unauthorized();
  }

  const session = await sessionFor(user);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id, tenantId: tenant.id }, data: { lastLoginAt: new Date() } });
    await recordAudit(tx, { action: "auth.login_success" }, { ...auditActor, actorUserId: user.id });
  });
  return session;
}

function staffScope(tenantId: string | null) {
  return tenantId === null ? { tenantId, isPlatformAdmin: true } : { tenantId };
}

function withinStaffScope<T>(tenantId: string | null, query: () => Promise<T>) {
  return tenantId === null ? withoutTenantScope(query) : query();
}

export async function refreshSession(token: string, expectedTenantId?: string): Promise<RefreshedSession> {
  let payload: unknown;
  try {
    payload = jwt.verify(token, secret("JWT_REFRESH_SECRET"));
  } catch {
    throw unauthorized("Invalid or expired refresh token");
  }

  const parsed = z.object({ userId: z.string().min(1), tenantId: z.string().min(1).nullable(), typ: z.literal("refresh"),
    firebaseAuthTime: z.number().optional(), firebaseMfa: z.boolean().optional(),
    localPasswordVersion: z.number().int().positive().optional() }).safeParse(payload);
  // An access token verified with the refresh secret would already have failed
  // above; the `typ` check also rejects any future token minted with it.
  if (!parsed.success) throw unauthorized("Invalid or expired refresh token");
  if (expectedTenantId && expectedTenantId !== parsed.data.tenantId) throw unauthorized("Refresh token belongs to another workspace");

  const { userId, tenantId } = parsed.data;
  const user = await withinStaffScope(tenantId, () => db.user.findUnique({
    where: { id: userId, ...staffScope(tenantId) },
    include: { role: true, unitAssignments: true }
  }));
  if (!user || !user.isActive) throw unauthorized("Invalid or expired refresh token");
  if (selectionEnabled() && !expectedTenantId && !user.isPlatformAdmin) throw unauthorized("Gunakan alamat koperasi untuk masuk kembali.");
  if (expectedTenantId && user.isPlatformAdmin) throw unauthorized("Gunakan situs pusat untuk akun admin platform.");

  if (!user.isPlatformAdmin) {
    if (!tenantId) throw unauthorized();
    const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { isActive: true } });
    if (!tenant?.isActive) throw unauthorized("Invalid or expired refresh token");
  }

  const uid = await firebaseUidFor(user);
  if (parsed.data.firebaseMfa && !uid) throw unauthorized("Sesi berakhir. Silakan masuk kembali.");
  const localVersion = parsed.data.localPasswordVersion === undefined ? undefined : new Date(parsed.data.localPasswordVersion);
  if (localVersion) {
    if (!uid || parsed.data.firebaseAuthTime) throw unauthorized();
    await assertLocalStaffSession(uid, localVersion, parsed.data.firebaseMfa);
  } else if (uid) await assertFirebaseSession(uid, parsed.data.firebaseAuthTime);
  const { accessToken, refreshToken } = await sessionFor(user, parsed.data.firebaseAuthTime, parsed.data.firebaseMfa, localVersion);
  return { accessToken, refreshToken };
}

export async function getMe(userId: string, tenantId: string | null): Promise<User | null> {
  const user = await withinStaffScope(tenantId, () => db.user.findFirst({
    where: { id: userId, ...staffScope(tenantId) },
    include: { role: true, unitAssignments: true }
  }));
  return user ? toPublicUser(user) : null;
}

/** Self-service profile edit — name/email only; role/isActive are admin-only (see modules/users). */
export async function updateProfile(
  userId: string,
  tenantId: string | null,
  data: { name: string; email: string }
): Promise<User> {
  const user = await withinStaffScope(tenantId, () => db.user.findFirst({ where: { id: userId, ...staffScope(tenantId) } }));
  if (!user) throw unauthorized();

  if ((user.firebaseUid || user.identityId) && data.email !== user.email) throw validationError("Email masuk dikelola melalui Firebase.");
  if (data.email !== user.email) {
    const duplicate = await withinStaffScope(tenantId, () => db.user.findFirst({
      where: { ...staffScope(tenantId), email: { equals: data.email, mode: "insensitive" } }
    }));
    if (duplicate) throw conflict(`Email ${data.email} sudah digunakan`);
  }

  const updated = await withinStaffScope(tenantId, () => db.user.update({
    where: { id: userId, ...staffScope(tenantId) },
    data: { name: data.name, email: data.email },
    include: { role: true, unitAssignments: true }
  }));
  return toPublicUser(updated);
}

export async function changePassword(
  userId: string,
  tenantId: string | null,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const user = await withinStaffScope(tenantId, () => db.user.findFirst({ where: { id: userId, ...staffScope(tenantId) } }));
  if (!user) throw unauthorized();

  if (user.firebaseUid || user.identityId || !user.passwordHash) throw validationError("Gunakan Lupa kata sandi pada halaman masuk untuk akun Firebase.");
  const ok = await verifyPassword(currentPassword, user.passwordHash);
  if (!ok) throw unauthorized("Password saat ini salah");

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  await withinStaffScope(tenantId, () => db.user.update({ where: { id: userId, ...staffScope(tenantId) }, data: { passwordHash } }));
}
