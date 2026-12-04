import { Prisma } from "@prisma/client";
import { ErrorCode, type AuthClaims } from "@siskop/types";
import { z } from "zod";
import { db, type TxClient } from "../../lib/db.js";
import { AppError, conflict, forbidden, notFound } from "../../lib/errors.js";
import { recordAudit } from "../audit-log/service.js";
import { verifyFirebaseIdentity } from "../onboarding/firebase.js";
import { firebaseUidFor } from "../tenant-access/identity.js";
import { withoutTenantScope } from "../../lib/tenant-scope.js";

type Kind = "LOAN_DISBURSEMENT" | "PARTNER_PAYOUT_ACCOUNT";
type Actor = { id: string; name: string; uid: string; authTime: number };
const proofSchema = z.string().min(1).max(10000);
const VERIFY_SECONDS = 120;

export const financialApprovalEnabled = () => process.env.FINANCIAL_APPROVAL_REQUIRED === "true";
export const loanApprovalScope = (tenantId: string) => `tenant:${tenantId}`;
export const platformApprovalScope = "platform";
export const approvalProof = z.object({ idToken: proofSchema });

export async function verifyFinancialActor(auth: AuthClaims, input: unknown, kind: Kind, approving = false): Promise<Actor> {
  const idToken = proofSchema.safeParse(input);
  if (!idToken.success) throw new AppError(ErrorCode.MFA_REQUIRED, "Masuk kembali dengan kode autentikator untuk melanjutkan.");
  const proof = await verifyFirebaseIdentity(idToken.data);
  const user = await withoutTenantScope(() => db.user.findFirst({
    where: { id: auth.userId, tenantId: auth.tenantId, isActive: true }, include: { role: true }
  }));
  if (!user || (kind === "PARTNER_PAYOUT_ACCOUNT" ? !user.isPlatformAdmin : user.isPlatformAdmin || !auth.permissions.loans.create))
    throw forbidden("Anda tidak memiliki izin untuk tindakan ini.");
  if (kind === "LOAN_DISBURSEMENT") {
    const permissions = user.role.permissions as unknown as AuthClaims["permissions"];
    if (!permissions.loans?.create || (approving && !permissions.loans.update)) throw forbidden("Anda tidak memiliki izin pencairan pinjaman.");
  }
  if (!proof.firebaseMfa || proof.uid !== await firebaseUidFor(user) ||
      !Number.isInteger(proof.authTime) || proof.authTime * 1000 < Date.now() - VERIFY_SECONDS * 1000 ||
      proof.authTime > Math.ceil(Date.now() / 1000)) {
    throw new AppError(ErrorCode.MFA_REQUIRED, "Verifikasi dengan akun yang sedang masuk dan kode autentikator baru.");
  }
  return { id: user.id, name: user.name, uid: proof.uid, authTime: proof.authTime };
}

async function consumeVerification(tx: TxClient, actor: Actor) {
  if (actor.authTime * 1000 < Date.now() - VERIFY_SECONDS * 1000)
    throw new AppError(ErrorCode.MFA_REQUIRED, "Verifikasi kedaluwarsa. Masuk kembali dengan kode autentikator.");
  try {
    await tx.financialVerification.create({ data: { firebaseUid: actor.uid, authTime: actor.authTime } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      throw conflict("Verifikasi sudah digunakan. Masuk kembali dengan kode autentikator.");
    throw error;
  }
  await tx.financialVerification.deleteMany({ where: { authTime: { lt: Math.floor(Date.now() / 1000) - 600 } } });
}

export async function requestFinancialApproval(tx: TxClient, scope: string, kind: Kind, targetId: string, actor: Actor,
  payload: Prisma.InputJsonObject, summary: Prisma.InputJsonObject) {
  await consumeVerification(tx, actor);
  const approval = await tx.financialApproval.create({
    data: { scope, kind, targetId, payload, summary, requestedBy: actor.id,
      requesterName: actor.name, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) },
    select: { id: true }
  });
  await recordAudit(tx, { action: "financial_approval.requested", entityType: kind, entityId: approval.id, after: { targetId } });
  return { approvalId: approval.id };
}

export async function pendingFinancialApprovals(scope: string, kind: Kind, userId: string, targetId?: string, allowedTargets?: string[]) {
  if (!financialApprovalEnabled()) return { enabled: false, items: [] };
  const rows = await db.financialApproval.findMany({
    where: { scope, kind, approvedAt: null, expiresAt: { gt: new Date() },
      ...(allowedTargets ? { targetId: { in: allowedTargets } } : targetId ? { targetId } : {}) },
    select: { id: true, targetId: true, summary: true, requestedBy: true, requesterName: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 50
  });
  return { enabled: true, items: rows.map(({ requestedBy, ...row }) => ({ ...row, canApprove: requestedBy !== userId })) };
}

export async function loadFinancialApproval(scope: string, kind: Kind, id: string, actor: Actor, targetId?: string) {
  if (!financialApprovalEnabled()) throw notFound();
  const row = await db.financialApproval.findFirst({ where: { id, scope, kind, ...(targetId ? { targetId } : {}), approvedAt: null, expiresAt: { gt: new Date() } } });
  if (!row) throw notFound("Permintaan tidak ditemukan, sudah diproses, atau kedaluwarsa.");
  if (row.requestedBy === actor.id) throw forbidden("Permintaan harus disetujui oleh petugas lain.");
  return row;
}

export async function approveFinancialRequest(tx: TxClient, scope: string, kind: Kind, id: string, actor: Actor) {
  const updated = await tx.financialApproval.updateMany({
    where: { id, scope, kind, requestedBy: { not: actor.id }, approvedAt: null, expiresAt: { gt: new Date() } },
    data: {
      approvedBy: actor.id, approvedAt: new Date(),
      ...(kind === "PARTNER_PAYOUT_ACCOUNT" ? { payload: {}, summary: {} } : {})
    }
  });
  if (updated.count !== 1) throw conflict("Permintaan sudah diproses atau kedaluwarsa.");
  await consumeVerification(tx, actor);
  await recordAudit(tx, { action: "financial_approval.approved", entityType: kind, entityId: id });
}

export async function redactExpiredPayoutApprovals(asOf: Date) {
  const { count } = await db.financialApproval.updateMany({
    where: {
      scope: platformApprovalScope,
      kind: "PARTNER_PAYOUT_ACCOUNT",
      approvedAt: null,
      expiresAt: { lte: asOf },
      OR: [{ payload: { not: {} } }, { summary: { not: {} } }]
    },
    data: { payload: {}, summary: {} }
  });
  return { redacted: count, failed: 0 };
}
