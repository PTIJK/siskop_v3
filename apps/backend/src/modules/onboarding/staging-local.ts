import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { db, type TxClient } from "../../lib/db.js";
import { unauthorized, validationError } from "../../lib/errors.js";
import { verifyPassword } from "../../lib/password.js";

export function stagingLocalIdentityEnabled(): boolean {
  if (process.env.IDENTITY_PROVIDER !== "staging-local") return false;
  if (process.env.SISKOP_HOSTING !== "hostinger-staging" || process.env.PUBLIC_APP_URL !== "https://nextcoop.tech" ||
      process.env.FIREBASE_PROJECT_ID || process.env.FIREBASE_AUTH_EMULATOR_HOST ||
      process.env.FIREBASE_ACCOUNT_PROVISIONING_ENABLED === "true" || !process.env.STAGING_IDENTITY_SECRET ||
      process.env.STAGING_IDENTITY_SECRET.length < 32) throw new Error("Local identity is restricted to isolated Hostinger staging");
  return true;
}

const credentials = z.object({ email: z.string().trim().email().max(254).transform(v => v.toLowerCase()),
  password: z.string().min(1).max(72).refine(v => Buffer.byteLength(v) <= 72, "Kata sandi maksimal 72 byte"),
  register: z.boolean().default(false) }).strict();
const audience = "nexcoop-staging-identity";
const issuer = "https://nextcoop.tech";
const dummy = "$2a$12$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";

export async function createStagingAccount(tx: TxClient, input: { email: string; password: string }, verified = false) {
  if (!stagingLocalIdentityEnabled()) throw unauthorized();
  const data = credentials.parse({ email: input.email, password: input.password });
  if (data.password.length < 8) throw validationError("Kata sandi minimal 8 karakter");
  return tx.accountIdentity.create({ data: { firebaseUid: `local:${randomUUID()}`, localEmail: data.email,
    localPasswordHash: await bcrypt.hash(data.password, 12), localPasswordChangedAt: new Date(),
    localEmailVerifiedAt: verified ? new Date() : null } });
}

export async function stagingIdentityToken(input: unknown) {
  if (!stagingLocalIdentityEnabled()) throw unauthorized();
  const data = credentials.parse(input);
  let account = await db.accountIdentity.findUnique({ where: { localEmail: data.email } });
  if (!account && data.register) {
    try { account = await db.$transaction(tx => createStagingAccount(tx, { email: data.email, password: data.password })); }
    catch (error) {
      if (!(typeof error === "object" && error && "code" in error && error.code === "P2002")) throw error;
      account = await db.accountIdentity.findUnique({ where: { localEmail: data.email } });
    }
  }
  const valid = await verifyPassword(data.password, account?.localPasswordHash ?? dummy);
  if (!valid || !account?.isActive || !account.localPasswordHash) throw unauthorized("Email atau kata sandi tidak cocok.");
  return jwt.sign({ uid: account.firebaseUid, version: account.localPasswordChangedAt?.getTime(),
    authTime: Math.floor(Date.now() / 1000) }, process.env.STAGING_IDENTITY_SECRET!,
    { algorithm: "HS256", audience, issuer, expiresIn: "10m" });
}

export async function verifyStagingIdentity(ticket: string) {
  if (!stagingLocalIdentityEnabled()) throw unauthorized();
  try {
    const claims = z.object({ uid: z.string().startsWith("local:"), version: z.number(), authTime: z.number().int() })
      .parse(jwt.verify(ticket, process.env.STAGING_IDENTITY_SECRET!, { algorithms: ["HS256"], audience, issuer }));
    const account = await db.accountIdentity.findUnique({ where: { firebaseUid: claims.uid } });
    if (!account?.isActive || !account.localEmail || !account.localPasswordHash ||
        account.localPasswordChangedAt?.getTime() !== claims.version) throw new Error("Revoked staging identity");
    return { uid: account.firebaseUid, email: account.localEmail, provider: "password" as const,
      authTime: claims.authTime, emailVerified: account.localEmailVerifiedAt !== null, firebaseMfa: false };
  } catch { throw unauthorized("Sesi masuk tidak valid atau kedaluwarsa. Silakan masuk kembali."); }
}

export async function assertStagingSession(uid: string, authTime: number | undefined) {
  if (!stagingLocalIdentityEnabled() || !uid.startsWith("local:") || !authTime) throw unauthorized();
  const account = await db.accountIdentity.findUnique({ where: { firebaseUid: uid } });
  if (!account?.isActive || !account.localPasswordHash || !account.localPasswordChangedAt ||
      authTime < Math.floor(account.localPasswordChangedAt.getTime() / 1000)) throw unauthorized("Sesi berakhir. Silakan masuk kembali.");
}
