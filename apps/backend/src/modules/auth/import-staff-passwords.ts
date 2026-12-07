import { z } from "zod";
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


/** The operator credential is confined to this operation and output contains only counts. */
export async function importFirebaseStaffPasswords(accessToken: string, apply = false) {
  const uids = new Set(staffRoster());
  if (process.env.SISKOP_HOSTING !== "hostinger-production" ||
      process.env.FIREBASE_PROJECT_ID !== "siskop-d0f8c" || uids.size !== 7 || !accessToken || /\s/.test(accessToken))
    throw new Error("Expected the configured seven-account roster and an operator credential");
  const api = "https://identitytoolkit.googleapis.com";
  async function read(path: string, params?: URLSearchParams): Promise<unknown> {
    const url = new URL(path, api);
    if (params) url.search = params.toString();
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}`, "X-Goog-User-Project": "siskop-d0f8c" }, redirect: "error", signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`Firebase password export returned HTTP ${response.status}`);
    return response.json();
  }
  const result = z.object({ signIn: z.object({ hashConfig: z.object({ algorithm: z.literal("SCRYPT"), signerKey: z.string().min(1),
    saltSeparator: z.string().optional(), rounds: z.number(), memoryCost: z.number()
  }) }) }).safeParse(await read("/admin/v2/projects/siskop-d0f8c/config"));
  if (!result.success) throw new Error("Firebase password-hash configuration is unavailable to the operator");

  const records: FirebasePasswordExport[] = [];
  const account = z.object({
    localId: z.string(), email: z.string().optional(), disabled: z.boolean().optional(), emailVerified: z.boolean().optional(),
    passwordHash: z.string().optional(), salt: z.string().optional(),
    providerUserInfo: z.array(z.object({ providerId: z.string() })).default([]), mfaInfo: z.array(z.unknown()).optional()
  });
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ maxResults: "1000" });
    if (pageToken) params.set("nextPageToken", pageToken);
    const page = z.object({ users: z.array(z.unknown()).default([]), nextPageToken: z.string().optional() })
      .parse(await read("/v1/projects/siskop-d0f8c/accounts:batchGet", params));
    for (const candidate of page.users) {
      const id = z.object({ localId: z.string() }).safeParse(candidate);
      if (!id.success || !uids.has(id.data.localId)) continue;
      const user = account.parse(candidate);
      records.push({ uid: user.localId, email: user.email, disabled: user.disabled, emailVerified: user.emailVerified,
        passwordHash: user.passwordHash === "UkVEQUNURUQ=" ? undefined : user.passwordHash, passwordSalt: user.salt,
        providerData: user.providerUserInfo, multiFactor: user.mfaInfo ? { enrolledFactors: user.mfaInfo } : undefined });
    }
    pageToken = page.nextPageToken;
  } while (pageToken && records.length < uids.size);

  return importAllowlistedStaffPasswords(records, result.data.signIn.hashConfig, apply);
}
