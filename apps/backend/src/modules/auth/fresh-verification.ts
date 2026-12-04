import { Prisma } from "@prisma/client";
import { ErrorCode } from "@siskop/types";
import { z } from "zod";
import type { TxClient } from "../../lib/db.js";
import { AppError, conflict } from "../../lib/errors.js";
import { verifyFirebaseIdentity } from "../onboarding/firebase.js";
import { firebaseUidFor } from "../tenant-access/identity.js";

const proofSchema = z.string().min(1).max(10000);
export const approvalProof = z.object({ idToken: proofSchema });
const VERIFY_SECONDS = 120;

type Verification = { uid: string; authTime: number };
type FirebaseIdentity = Awaited<ReturnType<typeof verifyFirebaseIdentity>>;

export async function readAuthenticatorProof(input: unknown): Promise<FirebaseIdentity> {
  const token = proofSchema.safeParse(input);
  if (!token.success) throw new AppError(ErrorCode.MFA_REQUIRED, "Masuk kembali dengan kode autentikator untuk melanjutkan.");
  return verifyFirebaseIdentity(token.data);
}

export async function verifyAuthenticatorFor(
  proof: FirebaseIdentity,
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
