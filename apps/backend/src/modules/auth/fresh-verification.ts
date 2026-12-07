import { Prisma } from "@prisma/client";
import { ErrorCode } from "@siskop/types";
import { z } from "zod";
import type { TxClient } from "../../lib/db.js";
import { AppError, conflict } from "../../lib/errors.js";
import { verifyFirebaseIdentity } from "../onboarding/firebase.js";
import { firebaseUidFor } from "../tenant-access/identity.js";
import jwt from "jsonwebtoken";
import { createHmac } from "node:crypto";
import { localTotpKey } from "./local-totp.js";
import { assertLocalStaffSession, authenticateGoogleStaffPassword } from "./staff-password-activation.js";

const proofSchema = z.string().min(1).max(10000);
export const approvalProof = z.object({ idToken: proofSchema });
const VERIFY_SECONDS = 120;

type Verification = { uid: string; authTime: number };
type FirebaseIdentity = Awaited<ReturnType<typeof verifyFirebaseIdentity>>;
type AuthenticatorProof = Pick<FirebaseIdentity, "uid" | "authTime" | "firebaseMfa"> & { localPasswordVersion?: number };
const localPrefix = "local-financial:";
const audience = "nexkop-financial-verification";
const signingKey = () => createHmac("sha256", localTotpKey()).update(audience).digest();

export async function createLocalFinancialProof(input: unknown, email: string, uid: string, passwordVersion: number) {
  const credentials = z.object({ password: z.string(), code: z.string() }).strict().parse(input);
  const proof = await authenticateGoogleStaffPassword({ email, ...credentials });
  if (!("uid" in proof) || !proof.firebaseMfa || proof.uid !== uid || proof.localPasswordVersion.getTime() !== passwordVersion)
    throw new AppError(ErrorCode.MFA_REQUIRED, "Masuk kembali dengan autentikator lokal.");
  return localPrefix + jwt.sign({ uid, authTime: proof.authTime, localPasswordVersion: passwordVersion },
    signingKey(), { audience, algorithm: "HS256", expiresIn: VERIFY_SECONDS });
}

export async function readAuthenticatorProof(input: unknown): Promise<AuthenticatorProof> {
  const token = proofSchema.safeParse(input);
  if (!token.success) throw new AppError(ErrorCode.MFA_REQUIRED, "Masuk kembali dengan kode autentikator untuk melanjutkan.");
  if (!token.data.startsWith(localPrefix)) return verifyFirebaseIdentity(token.data);
  try {
    const proof = z.object({ uid: z.string().min(1), authTime: z.number().int(), localPasswordVersion: z.number().int().positive() })
      .parse(jwt.verify(token.data.slice(localPrefix.length), signingKey(), { audience, algorithms: ["HS256"] }));
    await assertLocalStaffSession(proof.uid, new Date(proof.localPasswordVersion), true);
    return { ...proof, firebaseMfa: true };
  } catch {
    throw new AppError(ErrorCode.MFA_REQUIRED, "Bukti autentikator tidak valid atau sudah kedaluwarsa.");
  }
}

export async function verifyAuthenticatorFor(
  proof: AuthenticatorProof,
  user: Parameters<typeof firebaseUidFor>[0]
): Promise<Verification> {
  const now = Date.now();
  if (!proof.firebaseMfa || proof.uid !== await firebaseUidFor(user) ||
      !Number.isInteger(proof.authTime) || proof.authTime * 1000 < now - VERIFY_SECONDS * 1000 ||
      proof.authTime > Math.ceil(now / 1000)) {
    throw new AppError(ErrorCode.MFA_REQUIRED, "Verifikasi dengan akun yang sedang masuk dan kode autentikator baru.");
  }
  return { uid: proof.uid, authTime: proof.authTime };
}

export async function consumeVerification(tx: TxClient, proof: Verification): Promise<void> {
  if (proof.authTime * 1000 < Date.now() - VERIFY_SECONDS * 1000)
    throw new AppError(ErrorCode.MFA_REQUIRED, "Verifikasi kedaluwarsa. Masuk kembali dengan kode autentikator.");
  try {
    await tx.financialVerification.create({ data: { firebaseUid: proof.uid, authTime: proof.authTime } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      throw conflict("Verifikasi sudah digunakan. Masuk kembali dengan kode autentikator.");
    throw error;
  }
  await tx.financialVerification.deleteMany({ where: { authTime: { lt: Math.floor(Date.now() / 1000) - 600 } } });
}
