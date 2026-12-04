import { Prisma } from "@prisma/client";
import type { OpeningBooksReview } from "@siskop/types";
import { z } from "zod";
import { db, type TxClient } from "../../lib/db.js";
import { conflict } from "../../lib/errors.js";
import { moneySchema } from "../../lib/money.js";
import { recordAudit } from "../audit-log/service.js";
import { financialApprovalEnabled } from "../financial-approval/service.js";
import { enrolledLoanApprovers } from "../loans/disbursement-readiness.js";

export const openBooksSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("fresh") }).strict(),
  z.object({
    mode: z.literal("reconcile"),
    members: z.number().int().nonnegative(),
    savings: moneySchema("Saldo simpanan"),
    principal: moneySchema("Sisa pokok pinjaman"),
    trialBalanceConfirmed: z.literal(true),
    journalVersion: z.number().int().nonnegative()
  }).strict()
]);

async function openingTotals(tx: TxClient, tenantId: string) {
  const [members, savings, loans, receipts, tenant, loansWithoutSchedule] = await Promise.all([
    tx.member.count({ where: { tenantId } }),
    tx.saving.aggregate({ where: { tenantId }, _sum: { balance: true } }),
    tx.loanInstallment.aggregate({
      where: { tenantId, loan: { status: { in: ["ACTIVE", "PENDING", "DEFAULTED"] } } },
      _sum: { principalDue: true, principalPaid: true }
    }),
    tx.excelImportReceipt.count({ where: { tenantId } }),
    tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { journalSeq: true } }),
    tx.loan.count({ where: { tenantId, status: { in: ["ACTIVE", "PENDING", "DEFAULTED"] }, installments: { none: {} } } })
  ]);
  const savingsBalance = savings._sum.balance ?? new Prisma.Decimal(0);
  const principal = (loans._sum.principalDue ?? new Prisma.Decimal(0)).minus(loans._sum.principalPaid ?? 0);
  const mode = receipts || tenant.journalSeq || members || loansWithoutSchedule || !savingsBalance.isZero() || !principal.isZero() ? "reconcile" : "fresh";
  return { mode, members, savings: savingsBalance.toString(), principal: principal.toString(), loansWithoutSchedule, journalVersion: tenant.journalSeq } satisfies Omit<OpeningBooksReview, "approvers">;
}

async function approverReadiness(tenantId: string): Promise<OpeningBooksReview["approvers"]> {
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { trialRequestedAt: true } });
  if (tenant.trialRequestedAt) return "trial_limited";
  if (!financialApprovalEnabled()) return "not_required";
  if (!(await db.loanConfig.findFirst({ where: { tenantId, isActive: true }, select: { id: true } }))) return "not_required";

  return enrolledLoanApprovers(tenantId);
}

export async function reviewOpeningBooks(tenantId: string): Promise<OpeningBooksReview> {
  const [totals, approvers] = await Promise.all([
    db.$transaction((tx) => openingTotals(tx, tenantId), { isolationLevel: "RepeatableRead" }),
    approverReadiness(tenantId)
  ]);
  return { ...totals, approvers };
}

export async function openBooks(tenantId: string, input: z.infer<typeof openBooksSchema>) {
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { setupStep: true } });
  if (tenant.setupStep === null) return { setupStep: null };
  if (tenant.setupStep !== "DATA") throw conflict("Selesaikan persiapan koperasi sebelum membuka buku.");
  const approvers = await approverReadiness(tenantId);
  if (approvers === "missing" || approvers === "unavailable") {
    throw conflict(approvers === "missing"
      ? "Siapkan dua pengguna berizin dengan autentikator pada unit yang sama sebelum membuka buku."
      : "Status autentikator belum dapat diperiksa. Coba lagi sebelum membuka buku.");
  }

  return db.$transaction(async (tx) => {
    // Excel commit takes this same lock before applying any new opening data.
    await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR UPDATE`;
    const current = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { setupStep: true } });
    if (current.setupStep === null) return { setupStep: null };
    if (current.setupStep !== "DATA") throw conflict("Selesaikan persiapan koperasi sebelum membuka buku.");
    const totals = await openingTotals(tx, tenantId);
    if (totals.loansWithoutSchedule) throw conflict("Lengkapi jadwal pinjaman sebelum merekonsiliasi sisa pokok.");
    if (input.mode !== totals.mode) throw conflict("Data awal berubah. Muat ulang dan periksa kembali sebelum membuka buku.");
    if (input.mode === "reconcile" && input.journalVersion !== totals.journalVersion)
      throw conflict("Neraca saldo berubah. Periksa kembali sebelum membuka buku.");
    if (input.mode === "reconcile" &&
        (input.members !== totals.members || !input.savings.eq(totals.savings) || !input.principal.eq(totals.principal))) {
      throw conflict("Jumlah anggota, saldo simpanan, atau sisa pokok pinjaman belum cocok dengan buku lama.");
    }
    await tx.tenant.update({ where: { id: tenantId }, data: { setupStep: null } });
    await recordAudit(tx, {
      action: "workspace.open_books", entityType: "Tenant", entityId: tenantId,
      after: { ...totals, trialBalanceConfirmed: input.mode === "reconcile" }
    });
    return { setupStep: null };
  });
}
