import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { expect, it, vi } from "vitest";
import { db } from "../src/lib/db.js";
import { loginWithStaffPassword } from "../src/modules/tenant-access/service.js";
import { registerTenant } from "../src/modules/auth/service.js";
import { issueGoogleStaffTemporaryPassword, replaceStaffTemporaryPassword } from "../src/modules/auth/staff-password-activation.js";

it("requires a verified Google staff address and consumes the temporary password once under concurrency", async () => {
  if (!new URL(process.env.DATABASE_URL ?? "postgresql://localhost/missing").pathname.endsWith("_test")) {
    throw new Error("Use an isolated _test database.");
  }
  vi.stubEnv("SISKOP_HOSTING", "hostinger-production");
  vi.stubEnv("STAFF_LOCAL_PASSWORD_ENABLED", "true");
  vi.stubEnv("JWT_SECRET", "fixture-access-secret");
  vi.stubEnv("JWT_REFRESH_SECRET", "fixture-refresh-secret");
  const slug = `staff-qa-${randomUUID().slice(0, 8)}`;
  const email = `${slug}@example.test`;
  const setup = await registerTenant({ tenantName: "Fixture", slug, registrationNo: slug, address: "Jakarta",
    type: "KONVENSIONAL", adminName: "Fixture staff", adminEmail: email, password: "Test-only-123",
    firstUnit: { type: "KSP", name: "Simpan pinjam" } });
  const identity = await db.accountIdentity.create({ data: { firebaseUid: randomUUID(), localEmail: email } });
  try {
    const ordinary = await db.role.create({ data: { tenantId: setup.user.tenantId, name: "Viewer", permissions: {} } });
    await db.user.update({ where: { id: setup.user.id, tenantId: setup.user.tenantId },
      data: { identityId: identity.id, authProvider: "google.com", roleId: ordinary.id } });
    await expect(issueGoogleStaffTemporaryPassword(identity.id)).rejects.toThrow();
    await db.accountIdentity.update({ where: { id: identity.id }, data: { localEmailVerifiedAt: new Date() } });
    const where = { id: setup.user.id, tenantId: setup.user.tenantId };
    await db.user.update({ where, data: { authProvider: "password" } });
    await expect(issueGoogleStaffTemporaryPassword(identity.id)).rejects.toThrow();
    await db.user.update({ where, data: { authProvider: "google.com" } });
    const { password } = await issueGoogleStaffTemporaryPassword(identity.id);
    const firstLogin = await loginWithStaffPassword({ email, password });
    expect(firstLogin).toEqual({ token: undefined, result: { next: "change_password", enrollment: null } });
    expect(await db.identitySession.count({ where: { identityId: identity.id } })).toBe(0);
    await expect(loginWithStaffPassword({ email, password: "incorrect-fixture-password" })).rejects.toThrow();
    const newPasswords = ["Fixture-owner-password-one", "Fixture-owner-password-two"];
    const attempts = await Promise.allSettled(newPasswords.map(newPassword =>
      replaceStaffTemporaryPassword({ email, temporaryPassword: password, newPassword })));
    expect(attempts.filter(attempt => attempt.status === "fulfilled")).toHaveLength(1);
    const account = await db.accountIdentity.findUniqueOrThrow({ where: { id: identity.id } });
    expect(account.localTemporaryPasswordExpiresAt).toBeNull();
    expect(await bcrypt.compare(newPasswords[attempts.findIndex(attempt => attempt.status === "fulfilled")]!, account.localPasswordHash!)).toBe(true);
    await expect(replaceStaffTemporaryPassword({ email, temporaryPassword: password, newPassword: newPasswords[0] })).rejects.toThrow();
    await expect(issueGoogleStaffTemporaryPassword(identity.id)).rejects.toThrow();
  } finally {
    await db.tenant.delete({ where: { id: setup.user.tenantId } });
    await db.accountIdentity.delete({ where: { id: identity.id } });
    vi.unstubAllEnvs();
  }
}, 20_000);
