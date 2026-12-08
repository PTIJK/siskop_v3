import type { AuthClaims } from "@siskop/types";
import { db, type TxClient } from "../../lib/db.js";
import { withoutTenantScope } from "../../lib/tenant-scope.js";
import { forbidden } from "../../lib/errors.js";
import { firebaseAuth, requireFirebaseUserUpdatePermission, verifyFirebaseIdentity } from "../onboarding/firebase.js";
import { recordAudit } from "../audit-log/service.js";
import { preservesStaffTotp, staffMfaDefault, staffMfaPolicy, staffMfaRolloutDeferred } from "./staff-mfa.js";

const SELECT_STAFF = {
  id: true, tenantId: true, isActive: true, isPlatformAdmin: true, firebaseUid: true,
  identity: { select: { firebaseUid: true, isActive: true } },
  role: { select: { permissions: true } }
} as const;
type Staff = {
  id: string; tenantId: string; isActive: boolean; isPlatformAdmin: boolean; firebaseUid: string | null;
  identity: { firebaseUid: string; isActive: boolean } | null;
  role: { permissions: unknown };
};
function protectedStaff(user: Staff) {
  return preservesStaffTotp(user.isPlatformAdmin, user.role.permissions as AuthClaims["permissions"]);
}

function staffUid(user: Staff) {
  return user.identity ? user.identity.isActive ? user.identity.firebaseUid : null : user.firebaseUid;
}

function canClearTotp(users: Staff[], uid: string) {
  return users.some((user) => user.isActive && staffUid(user) === uid) && !users.some(protectedStaff);
}

function staffForFirebaseUid(tx: TxClient, uid: string) {
  return withoutTenantScope(() => tx.user.findMany({
    where: { OR: [{ firebaseUid: uid }, { identity: { firebaseUid: uid } }] }, select: SELECT_STAFF
  }));
}

export async function assertStaffTotpEnrollmentAllowed(idToken: string): Promise<void> {
  const policy = await staffMfaPolicy();
  const ordinaryOff = policy ? !policy.staffMfaRequired : staffMfaDefault() === "ordinary-off";
  if (!ordinaryOff) return;
  const identity = await verifyFirebaseIdentity(idToken);
  const staff = await staffForFirebaseUid(db, identity.uid);
  if (canClearTotp(staff, identity.uid))
    throw forbidden("Autentikator dinonaktifkan untuk akun ini. Masuk dengan email dan kata sandi.");
}

async function clearOrdinaryTotp(tx: TxClient, uid: string, version: number): Promise<void> {
  // The policy lock prevents a completed switch back to On from racing a Firebase update.
  const [policy] = await tx.$queryRaw<{ ordinaryTotpCleanupVersion: number }[]>`
    SELECT "ordinaryTotpCleanupVersion" FROM "PlatformSecuritySetting"
    WHERE id = 'singleton' AND NOT "staffMfaRequired" AND "ordinaryTotpCleanupPending" FOR UPDATE
  `;
  if (policy?.ordinaryTotpCleanupVersion !== version) return;
  // Keep the matched staff rows and their roles stable during the provider update.
  await tx.$queryRaw`
    SELECT u.id FROM "User" u JOIN "Role" r ON r.id = u."roleId"
    WHERE u."firebaseUid" = ${uid} OR u."identityId" IN (
      SELECT id FROM "AccountIdentity" WHERE "firebaseUid" = ${uid}
    ) FOR SHARE OF u, r
  `;
  const staff = await staffForFirebaseUid(tx, uid);
  if (!canClearTotp(staff, uid)) return;
  const auth = await firebaseAuth();
  const account = await auth.getUser(uid);
  if (account.disabled || !account.providerData.some((provider) => provider.providerId === "password")) return;
  const factors = account.multiFactor?.enrolledFactors ?? [];
  const retained = factors.filter((factor) => factor.factorId !== "totp");
  if (retained.length === factors.length) return;
  // Phone factors have an editable SDK shape. Refuse an unfamiliar factor to preserve it.
  const { PhoneMultiFactorInfo } = await import("firebase-admin/auth");
  const phoneFactors = retained.filter((factor) => factor instanceof PhoneMultiFactorInfo);
  if (phoneFactors.length !== retained.length) throw new Error("Unsupported retained MFA factor");
  const target = staff.find((user) => user.isActive && staffUid(user) === account.uid)!;
  await withoutTenantScope(() => recordAudit(tx, { action: "platform.staff_totp.removed", entityType: "User", entityId: target.id }, {
    tenantId: target.tenantId, actorUserId: null, requestId: crypto.randomUUID()
  }));
  await auth.updateUser(account.uid, { multiFactor: {
    enrolledFactors: phoneFactors.map(({ uid, phoneNumber, displayName, enrollmentTime, factorId }) =>
      ({ uid, phoneNumber, displayName, enrollmentTime, factorId }))
  } });
}

export async function reconcileOrdinaryStaffTotp(): Promise<boolean> {
  if (staffMfaRolloutDeferred()) return false;
  let policy = await staffMfaPolicy();
  if (!policy && staffMfaDefault() === "ordinary-off") {
    await requireFirebaseUserUpdatePermission();
    policy = await db.platformSecuritySetting.upsert({
      where: { id: "singleton" },
      create: { staffMfaRequired: false, ordinaryTotpCleanupPending: true },
      update: {}
    });
  }
  if (policy?.staffMfaRequired !== false || !policy.ordinaryTotpCleanupPending) return false;
  const staff = await withoutTenantScope(() => db.user.findMany({ select: SELECT_STAFF }));
  const protectedUids = new Set(staff.filter(protectedStaff)
    .flatMap((user) => [user.firebaseUid, user.identity?.firebaseUid]));
  const uids = [...new Set(staff.filter((user) => user.isActive).map(staffUid))]
    .filter((uid): uid is string => uid !== null && uid > (policy.ordinaryTotpCleanupCursor ?? "") && !protectedUids.has(uid))
    .sort();
  let cursor = policy.ordinaryTotpCleanupCursor;
  let retryNeeded = policy.ordinaryTotpCleanupRetryNeeded;
  const deadline = Date.now() + 20_000;
  for (let from = 0; from < uids.length && Date.now() < deadline; from += 100) {
    const batch = uids.slice(from, from + 100);
    const { users } = await (await firebaseAuth()).getUsers(batch.map((uid) => ({ uid })));
    const accounts = new Map(users.map((account) => [account.uid, account]));
    for (const uid of batch) {
      if (Date.now() >= deadline) break;
      const account = accounts.get(uid);
      if (account && !account.disabled && account.providerData.some((provider) => provider.providerId === "password") &&
          account.multiFactor?.enrolledFactors.some((factor) => factor.factorId === "totp")) {
        try {
          await db.$transaction((tx) => clearOrdinaryTotp(tx, uid, policy.ordinaryTotpCleanupVersion), { timeout: 8000 });
        } catch {
          retryNeeded = true;
          console.error("Ordinary staff authenticator cleanup failed");
        }
      }
      cursor = uid;
    }
  }
  const done = !uids.length || cursor === uids.at(-1);
  const pending = !done || retryNeeded;
  const { count } = await db.platformSecuritySetting.updateMany({
    where: {
      id: "singleton", staffMfaRequired: false, ordinaryTotpCleanupCursor: policy.ordinaryTotpCleanupCursor,
      ordinaryTotpCleanupPending: true, ordinaryTotpCleanupVersion: policy.ordinaryTotpCleanupVersion,
      ordinaryTotpCleanupRetryNeeded: policy.ordinaryTotpCleanupRetryNeeded
    },
    data: {
      ordinaryTotpCleanupPending: pending,
      ordinaryTotpCleanupCursor: done ? null : cursor,
      ordinaryTotpCleanupRetryNeeded: !done && retryNeeded
    }
  });
  return count === 1 ? pending : (await staffMfaPolicy())?.ordinaryTotpCleanupPending ?? false;
}
