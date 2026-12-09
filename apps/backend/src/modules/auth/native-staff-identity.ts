import { randomUUID } from "node:crypto";
import type { TxClient } from "../../lib/db.js";

export const nativeStaffUidPrefix = "nexkop-local-";

export async function createNativeStaffIdentity(tx: TxClient, email: string, passwordHash: string, verifiedAt: Date | null) {
  const now = new Date();
  const identity = await tx.accountIdentity.create({ data: {
    firebaseUid: `${nativeStaffUidPrefix}${randomUUID()}`, localEmail: email,
    localEmailVerifiedAt: verifiedAt, localPasswordHash: passwordHash, localPasswordChangedAt: now
  } });
  return { email, identityId: identity.id, passwordHash: null, firebaseUid: null, authProvider: "password" };
}
