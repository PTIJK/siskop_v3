import type { Prisma } from "@prisma/client";
import type { AuthClaims, SessionClaims } from "@siskop/types";
import { db, type TxClient } from "../../lib/db.js";
import { conflict, forbidden, notFound } from "../../lib/errors.js";
import { recordAudit } from "../audit-log/service.js";
import { consumeVerification, readAuthenticatorProof, verifyAuthenticatorFor } from "../auth/fresh-verification.js";
import { withoutTenantScope } from "../../lib/tenant-scope.js";

type Kind = "LOAN_DISBURSEMENT" | "PARTNER_PAYOUT_ACCOUNT";
type Actor = { id: string; name: string; uid: string; authTime: number };

export const financialApprovalEnabled = () => process.env.FINANCIAL_APPROVAL_REQUIRED === "true";
export const loanApprovalScope = (tenantId: string) => `tenant:${tenantId}`;
export const platformApprovalScope = "platform";

export async function verifyFinancialActor(auth: SessionClaims, input: unknown, kind: Kind, approving = false): Promise<Actor> {
  const proof = await readAuthenticatorProof(input);
  if (proof.localPasswordVersion !== auth.localPasswordVersion)
    throw forbidden("Gunakan autentikator dari sesi yang sedang masuk.");
  const user = await withoutTenantScope(() => db.user.findFirst({
    where: { id: auth.userId, tenantId: auth.tenantId, isActive: true }, include: { role: true }
  }));
  if (!user || (kind === "PARTNER_PAYOUT_ACCOUNT" ? !user.isPlatformAdmin : user.isPlatformAdmin || !auth.permissions.loans.create))
    throw forbidden("Anda tidak memiliki izin untuk tindakan ini.");
  if (kind === "LOAN_DISBURSEMENT") {
    const permissions = user.role?.permissions as unknown as AuthClaims["permissions"];
    if (!permissions?.loans?.create || (approving && !permissions.loans.update)) throw forbidden("Anda tidak memiliki izin pencairan pinjaman.");
  }
  return { id: user.id, name: user.name, ...await verifyAuthenticatorFor(proof, user) };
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
