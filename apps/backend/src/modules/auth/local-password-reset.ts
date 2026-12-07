import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../../lib/db.js";
import { unauthorized } from "../../lib/errors.js";
import { nativeStaffUidPrefix } from "./native-staff-identity.js";
import { hashMigratedStaffPassword } from "./staff-password-activation.js";
import { accountEmail, localAccountPassword, localAccountsEnabled, localAccountToken, readAccountEmailToken, sendAccountEmailToken } from "./local-account-email.js";

const resettable: Prisma.AccountIdentityWhereInput = {
  isActive: true, localPasswordHash: { not: null },
  OR: [{ localEmailVerifiedAt: { not: null } }, { firebaseUid: { startsWith: nativeStaffUidPrefix } }],
  localPasswordChangedAt: { not: null }, localTemporaryPasswordExpiresAt: null,
  user: { is: { isActive: true, authProvider: { in: ["google.com", "password"] } } }
};

export async function requestLocalPasswordReset(input: unknown) {
  if (!localAccountsEnabled()) throw unauthorized();
  const { email } = z.object({ email: accountEmail }).strict().parse(input);
  const account = await db.accountIdentity.findFirst({
    where: { ...resettable, localEmail: email }, select: { id: true, localPasswordChangedAt: true }
  });
  if (account?.localPasswordChangedAt)
    await sendAccountEmailToken("password-reset", email, { identityId: account.id, version: account.localPasswordChangedAt.getTime() })
      .catch(() => console.error("NexKop password reset email was not delivered"));
}

export async function completeLocalPasswordReset(input: unknown) {
  const { token, password } = z.object({ token: localAccountToken, password: localAccountPassword }).strict().parse(input);
  const { email, identityId, version } = z.object({ email: accountEmail, identityId: z.string(), version: z.number() })
    .parse(readAccountEmailToken("password-reset", token));
  const hash = await hashMigratedStaffPassword(password);
  await db.$transaction(async tx => {
    const { count } = await tx.accountIdentity.updateMany({
      where: { ...resettable, id: identityId, localEmail: email, localPasswordChangedAt: new Date(version) },
      data: { localPasswordHash: hash, localEmailVerifiedAt: new Date(), localPasswordChangedAt: new Date(Math.max(Date.now(), version + 1)) }
    });
    if (count !== 1) throw unauthorized("Tautan tidak valid atau sudah digunakan.");
    await tx.identitySession.deleteMany({ where: { identityId } });
  });
}
