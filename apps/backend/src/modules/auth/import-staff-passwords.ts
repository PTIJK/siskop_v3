import type { Permissions } from "@siskop/types";
import { db } from "../../lib/db.js";
import { deriveUserRole } from "../../lib/user-mapper.js";
import { sealImportedStaffPassword } from "./imported-staff-password.js";
import { requiresStaffMfa } from "./staff-mfa.js";
import { staffLocalPasswordEnabled, staffLocalTotpEnabled } from "./staff-password-activation.js";

type FirebasePasswordExport = {
  uid: string;
  email?: string;
  disabled?: boolean;
  emailVerified?: boolean;
  passwordHash?: string;
  passwordSalt?: string;
  providerData: ReadonlyArray<{ providerId: string }>;
  multiFactor?: { enrolledFactors: readonly unknown[] };
};

type FirebaseScryptConfig = {
  algorithm: string;
  signerKey: string;
  saltSeparator?: string;
  rounds: number;
  memoryCost: number;
};

function staffRoster() {
  return (process.env.STAFF_PASSWORD_MIGRATION_UIDS ?? "").split(",").map(uid => uid.trim()).filter(Boolean);
}

export async function importAllowlistedStaffPasswords(
  records: readonly FirebasePasswordExport[], config: FirebaseScryptConfig, apply = false
) {
  const uids = staffRoster();
  if (!staffLocalPasswordEnabled() || !staffLocalTotpEnabled() || !uids.length || new Set(uids).size !== uids.length ||
      config.algorithm !== "SCRYPT") throw new Error("Staff password import is not configured");

  const accounts = await db.accountIdentity.findMany({
    where: { firebaseUid: { in: uids }, isActive: true, user: { is: {
      isActive: true, authProvider: "password", OR: [{ isPlatformAdmin: true }, { tenant: { isActive: true } }]
    } } },
    include: { user: { include: { role: true } } }
  });
  if (accounts.length !== uids.length) throw new Error("The allowlist does not match the active password accounts");

  const byUid = new Map(records.map(record => [record.uid, record]));
  const changes: { account: (typeof accounts)[number]; email: string; record: FirebasePasswordExport; hash: string }[] = [];
  for (const account of accounts) {
    if (account.localPasswordHash) continue;
    const user = account.user!;
    const email = user.email.toLowerCase();
    const record = byUid.get(account.firebaseUid);
    if (!record || record.disabled || record.email?.toLowerCase() !== email ||
      !record.providerData.some(provider => provider.providerId === "password") ||
      !record.passwordHash || !record.passwordSalt || (account.localEmail !== null && account.localEmail !== email)) {
      throw new Error("An allowlisted account has no matching exportable password");
    }
    if (record.multiFactor?.enrolledFactors.length || await requiresStaffMfa(deriveUserRole(user), user.role.permissions as unknown as Permissions)) {
      throw new Error("An allowlisted account requires authenticator enrollment before offline migration");
    }
    changes.push({ account, email, record, hash: sealImportedStaffPassword(account.id, {
      signerKey: config.signerKey, saltSeparator: config.saltSeparator ?? "", rounds: config.rounds, memoryCost: config.memoryCost,
      hash: record.passwordHash, salt: record.passwordSalt
    }) });
  }

  if (apply) await db.$transaction(async tx => {
    const now = new Date();
    for (const { account, email, record, hash } of changes) {
      const { count } = await tx.accountIdentity.updateMany({
        where: { id: account.id, firebaseUid: account.firebaseUid, isActive: true, localPasswordHash: null, localEmail: account.localEmail,
          user: { is: { id: account.user!.id, isActive: true, roleId: account.user!.roleId, authProvider: "password",
            email: { equals: email, mode: "insensitive" }, OR: [{ isPlatformAdmin: true }, { tenant: { isActive: true } }] } } },
        data: { localEmail: email, localPasswordHash: hash, localPasswordChangedAt: now,
          ...(record.emailVerified ? { localEmailVerifiedAt: now } : {}) }
      });
      if (count !== 1) throw new Error("An allowlisted account changed during import");
    }
  });

  return { eligible: accounts.length, existing: accounts.length - changes.length, imported: apply ? changes.length : 0 };
}
