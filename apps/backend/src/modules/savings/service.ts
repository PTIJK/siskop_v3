import { generateStandardCoaInTx } from "../config/service.js";
import { createHash } from "node:crypto";
import { Prisma, type TransactionType } from "@prisma/client";
import { endOfDay, parseISO, startOfDay } from "date-fns";
import { ErrorCode, isPokokSavingType, POKOK_SAVING_TYPES, type MemberSavingsSummary, type SavingStatement } from "@siskop/types";
import { applyTellerCash } from "../../lib/teller-cash.js";
import { addCollectorCash } from "../../lib/collector-batch.js";
import { db, type TxClient } from "../../lib/db.js";
import { AppError, conflict, notFound } from "../../lib/errors.js";
import { SAVING_ACCOUNT_KEYS, templateCode } from "../../lib/coaTemplate.js";
import { postSavingTransaction } from "../../lib/journal.js";
import { recordAudit } from "../audit-log/service.js";
import { getDefaultUnitId } from "../../lib/units.js";
import { withQuota } from "../../lib/pricing/entitlements.js";
import { validateRegulatoryRate } from "../../lib/regulatory-config.js";
import type {
  CreateSavingConfigInput,
  CreateSavingInput,
  ListSavingTransactionsQueryInput,
  ListSavingsQueryInput,
  SavingStatementQueryInput,
  SavingTransactionInput,
  UpdateSavingConfigInput
} from "./schema.js";

// ── Config ────────────────────────────────────────────────────────────────
// Package/entitlement gating (quota freeze on custom configs) is Phase 2 — no
// tenant has a package assigned yet, so every config is unfrozen in Phase 1.

export async function listSavingConfigs(tenantId: string) {
  return db.savingConfig.findMany({
    where: { tenantId, isActive: true },
    orderBy: { createdAt: "asc" }
  });
}

export async function createSavingConfig(tenantId: string, data: CreateSavingConfigInput) {
  validateRegulatoryRate("SAVING", data.rate);
  return withQuota(tenantId, "SAVING_TYPES", async (tx) => {
    const config = await tx.savingConfig.create({
      data: {
        tenantId,
        name: data.name,
        type: data.type,
        rateType: data.rateType,
        rate: data.rate,
        periodUnit: data.periodUnit,
        isDefault: false,
        isActive: true
      }
    });
    await tx.tenant.updateMany({ where: { id: tenantId, setupStep: "SAVINGS" }, data: { setupStep: "LOANS" } });
    await generateStandardCoaInTx(tx, tenantId);
    return config;
  });
}

export async function updateSavingConfig(tenantId: string, id: string, data: UpdateSavingConfigInput) {
  return db.$transaction(async (tx) => {
    // A new savings account takes a foreign-key lock here, so first use cannot race a type change.
    await tx.$queryRaw`SELECT id FROM "SavingConfig" WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`;
    const config = await tx.savingConfig.findFirst({ where: { id, tenantId } });
    if (!config) throw notFound("Konfigurasi simpanan tidak ditemukan");
    if (data.rate !== undefined) validateRegulatoryRate("SAVING", data.rate);
    const changesType = data.type !== undefined && data.type !== config.type;
    if (changesType) {
      if (await tx.saving.count({ where: { tenantId, savingConfigId: id } })) {
        throw conflict("Jenis simpanan tidak dapat diubah setelah rekening dibuat. Buat produk baru untuk jenis yang berbeda.");
      }
      const mappings = await tx.accountMapping.findMany({
        where: { tenantId, sourceType: "SAVING_CONFIG", sourceId: id, transactionKind: { in: ["DEPOSIT", "WITHDRAWAL", "SAVING_INTEREST"] } },
        include: { debitAccount: { select: { code: true } }, creditAccount: { select: { code: true } } }
      });
      const balanceCode = templateCode(SAVING_ACCOUNT_KEYS[config.type]);
      if (mappings.some(mapping => (mapping.transactionKind === "WITHDRAWAL" ? mapping.debitAccount.code : mapping.creditAccount.code) !== balanceCode)) {
        throw conflict("Pemetaan akun saldo khusus perlu diperiksa sebelum jenis simpanan diubah.");
      }
    }
    const updated = await tx.savingConfig.update({ where: { id, tenantId }, data });
    if (changesType) {
      await generateStandardCoaInTx(tx, tenantId);
      const balance = await tx.account.findFirstOrThrow({ where: { tenantId, code: templateCode(SAVING_ACCOUNT_KEYS[updated.type]) }, select: { id: true } });
      const where = { tenantId, sourceType: "SAVING_CONFIG" as const, sourceId: id };
      await tx.accountMapping.updateMany({ where: { ...where, transactionKind: { in: ["DEPOSIT", "SAVING_INTEREST"] } }, data: { creditAccountId: balance.id } });
      await tx.accountMapping.updateMany({ where: { ...where, transactionKind: "WITHDRAWAL" }, data: { debitAccountId: balance.id } });
    }
    return updated;
  });
}

// ── Saving accounts ───────────────────────────────────────────────────────

export async function listSavings(tenantId: string, query: ListSavingsQueryInput) {
  const { page, limit, search, memberId, type } = query;
  const skip = (page - 1) * limit;

  const where: Prisma.SavingWhereInput = {
    tenantId,
    isActive: true,
    ...(memberId ? { memberId } : {}),
    ...(type ? { savingConfig: { type } } : {}),
    ...(search
      ? {
          OR: [
            { member: { fullName: { contains: search, mode: "insensitive" } } },
            { member: { memberId: { contains: search, mode: "insensitive" } } }
          ]
        }
      : {})
  };

  const [items, total] = await Promise.all([
    db.saving.findMany({
      where,
      skip,
      take: limit,
      include: {
        member: { select: { memberId: true, fullName: true, accountNumber: true } },
        savingConfig: true
      },
      orderBy: { createdAt: "desc" }
    }),
    db.saving.count({ where })
  ]);

  return { items, meta: { page, limit, total } };
}

/**
 * The Simpanan list grouped by member: paginates over members (not savings) so
 * a member with several accounts appears exactly once per page.
 */
export async function listSavingsByMember(
  tenantId: string,
  query: ListSavingsQueryInput
): Promise<{ items: MemberSavingsSummary[]; meta: { page: number; limit: number; total: number } }> {
  const { page, limit, search, memberId, type } = query;
  const skip = (page - 1) * limit;

  const savingWhere: Prisma.SavingWhereInput = {
    tenantId,
    isActive: true,
    ...(type ? { savingConfig: { type } } : {})
  };
  const where: Prisma.MemberWhereInput = {
    tenantId,
    savings: { some: savingWhere },
    ...(memberId ? { id: memberId } : {}),
    ...(search
      ? {
          OR: [
            { fullName: { contains: search, mode: "insensitive" } },
            { memberId: { contains: search, mode: "insensitive" } }
          ]
        }
      : {})
  };

  const [members, total] = await Promise.all([
    db.member.findMany({
      where,
      skip,
      take: limit,
      select: {
        id: true,
        memberId: true,
        fullName: true,
        accountNumber: true,
        identityUnverified: true,
        savings: {
          where: savingWhere,
          select: { id: true, balance: true, savingConfig: { select: { name: true, type: true } } },
          orderBy: [{ savingConfig: { type: "asc" } }, { createdAt: "asc" }]
        }
      },
      orderBy: [{ fullName: "asc" }, { id: "asc" }]
    }),
    db.member.count({ where })
  ]);

  const items = members.map((m) => ({
    memberId: m.id,
    memberNumber: m.memberId,
    fullName: m.fullName,
    accountNumber: m.accountNumber,
    ...(m.identityUnverified && { identityUnverified: true }),
    totalBalance: m.savings.reduce((sum, s) => sum.add(s.balance), new Prisma.Decimal(0)).toFixed(2),
    savings: m.savings.map((s) => ({
      id: s.id,
      name: s.savingConfig.name,
      type: s.savingConfig.type,
      balance: s.balance.toFixed(2)
    }))
  }));

  return { items, meta: { page, limit, total } };
}

export async function getSavingById(tenantId: string, id: string) {
  const saving = await db.saving.findFirst({
    where: { id, tenantId },
    include: {
      member: { select: { memberId: true, fullName: true, accountNumber: true } },
      savingConfig: true,
      transactions: { orderBy: { createdAt: "desc" }, take: 20 }
    }
  });
  if (!saving) throw notFound("Rekening simpanan tidak ditemukan");
  return saving;
}

export async function createSaving(tenantId: string, data: CreateSavingInput, createdBy: string, requestKey?: string) {
  const payload = ["OPEN", data.memberId, data.savingConfigId, data.initialDeposit, !!data.cashAtTeller, data.tellerCashSessionId ?? null];
  return postWithRetry(tenantId, createdBy, requestKey, payload, async tx => {
    const member = await tx.member.findFirst({
      where: { id: data.memberId, tenantId, isActive: true }
    });
    if (!member) throw notFound("Anggota tidak ditemukan");

    const config = await tx.savingConfig.findFirst({
      where: { id: data.savingConfigId, tenantId, isActive: true }
    });
    if (!config) throw notFound("Konfigurasi simpanan tidak ditemukan");

    const unitId = await getDefaultUnitId(tenantId, tx);
    const tellerCashSessionId = data.cashAtTeller && data.initialDeposit > 0
      ? await applyTellerCash(tx, tenantId, createdBy, unitId, new Prisma.Decimal(data.initialDeposit), data.tellerCashSessionId)
      : undefined;
    const saving = await tx.saving.create({
      data: {
        tenantId,
        unitId,
        memberId: data.memberId,
        savingConfigId: data.savingConfigId,
        balance: data.initialDeposit,
        isActive: true
      }
    });

    // Even account creation posts to the journal when there's an opening
    // deposit — matches the pre-rescaffold system exactly.
    let initialDepositReference: string | null = null;
    if (data.initialDeposit > 0) {
      const transaction = await tx.savingTransaction.create({
        data: {
          savingId: saving.id,
          tenantId,
          type: "DEPOSIT",
          amount: data.initialDeposit,
          balanceAfter: saving.balance,
          note: "Setoran awal",
          createdBy,
          tellerCashSessionId
        }
      });
      initialDepositReference = transaction.reference;

      await postSavingTransaction(tx, {
        tenantId,
        unitId: saving.unitId,
        savingTransactionId: transaction.id,
        savingConfigId: data.savingConfigId,
        kind: "DEPOSIT",
        amount: data.initialDeposit,
        entryDate: transaction.createdAt,
        description: "Setoran awal simpanan"
      });
    }

    await recordAudit(tx, {
      action: "saving.create",
      reference: initialDepositReference,
      entityType: "Saving",
      entityId: saving.id,
      after: { memberId: saving.memberId, savingConfigId: saving.savingConfigId, balance: saving.balance }
    });

    return { ...saving, initialDepositReference };
  });
}

export async function listSavingTransactions(
  tenantId: string,
  savingId: string,
  query: ListSavingTransactionsQueryInput
) {
  const saving = await db.saving.findFirst({ where: { id: savingId, tenantId } });
  if (!saving) throw notFound("Rekening simpanan tidak ditemukan");

  const { page, limit } = query;
  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    db.savingTransaction.findMany({
      where: { savingId, tenantId },
      skip,
      take: limit,
      include: { createdByUser: { select: { name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }]
    }),
    db.savingTransaction.count({ where: { savingId, tenantId } })
  ]);

  return { items, meta: { page, limit, total } };
}

// WITHDRAWAL is the only balance-decreasing type — an explicit check, not a
// DEPOSIT one, so a future credit type defaults safely (same rule as
// reports/regulatory-service.ts#memberSavingsBreakdownAsOf).
function signedAmount(type: TransactionType, amount: Prisma.Decimal): Prisma.Decimal {
  return type === "WITHDRAWAL" ? amount.neg() : amount;
}

/**
 * Rekening Koran for one saving account. No balance snapshots are stored, so
 * the closing balance is today's `Saving.balance` minus everything posted after
 * the period, and each row's running balance walks forward from the opening
 * balance. Rows are oldest first, like a printed bank statement.
 */
export async function getSavingStatement(
  tenantId: string,
  savingId: string,
  query: SavingStatementQueryInput
): Promise<SavingStatement> {
  const saving = await db.saving.findFirst({
    where: { id: savingId, tenantId },
    select: {
      id: true,
      balance: true,
      member: { select: { memberId: true, fullName: true } },
      savingConfig: { select: { name: true, type: true } }
    }
  });
  if (!saving) throw notFound("Rekening simpanan tidak ditemukan");

  const start = startOfDay(parseISO(query.from));
  const end = endOfDay(parseISO(query.to));
  const [laterSums, transactions] = await Promise.all([
    db.savingTransaction.groupBy({
      by: ["type"],
      where: { savingId, tenantId, createdAt: { gt: end } },
      _sum: { amount: true }
    }),
    db.savingTransaction.findMany({
      where: { savingId, tenantId, createdAt: { gte: start, lte: end } },
      include: { createdByUser: { select: { name: true } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }]
    })
  ]);

  const zero = new Prisma.Decimal(0);
  const postedAfter = laterSums.reduce((sum, g) => sum.add(signedAmount(g.type, g._sum.amount ?? zero)), zero);
  const closingBalance = saving.balance.sub(postedAfter);
  const openingBalance = transactions.reduce((bal, t) => bal.sub(signedAmount(t.type, t.amount)), closingBalance);

  let running = openingBalance;
  let totalDebit = zero;
  let totalCredit = zero;
  const rows = transactions.map((t) => {
    const isDebit = t.type === "WITHDRAWAL";
    running = running.add(signedAmount(t.type, t.amount));
    if (isDebit) totalDebit = totalDebit.add(t.amount);
    else totalCredit = totalCredit.add(t.amount);
    return {
      id: t.id,
      reference: t.reference,
      date: t.createdAt.toISOString(),
      type: t.type,
      note: t.note,
      debit: (isDebit ? t.amount : zero).toString(),
      credit: (isDebit ? zero : t.amount).toString(),
      balance: running.toString(),
      createdByName: t.createdByUser?.name ?? null
    };
  });

  return {
    saving: {
      id: saving.id,
      configName: saving.savingConfig.name,
      type: saving.savingConfig.type,
      member: saving.member
    },
    period: { from: query.from, to: query.to },
    openingBalance: openingBalance.toString(),
    totalDebit: totalDebit.toString(),
    totalCredit: totalCredit.toString(),
    closingBalance: closingBalance.toString(),
    rows
  };
}

async function postWithRetry<T>(
  tenantId: string,
  userId: string,
  requestKey: string | undefined,
  payload: unknown[],
  post: (tx: TxClient) => Promise<T>
) {
  return db.$transaction(async tx => {
    if (!requestKey) return post(tx);

    // A newline cannot occur in the HTTP header keys used by other posting routes.
    const key = `savings\n${requestKey}`;
    const fingerprint = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([tenantId, userId, key])}, 0))`;
    const previous = await tx.idempotencyKey.findUnique({ where: { tenantId_userId_key: { tenantId, userId, key } } });
    if (previous) {
      const body = previous.responseBody as { fingerprint?: string; result?: T } | null;
      if (body?.fingerprint !== fingerprint || body.result === undefined) {
        throw conflict("Permintaan ini sudah digunakan. Periksa transaksi sebelumnya sebelum melanjutkan.");
      }
      return body.result;
    }
    const transaction = await post(tx);
    await tx.idempotencyKey.create({
      data: { tenantId, userId, key, responseStatus: 201, responseBody: { fingerprint, result: JSON.parse(JSON.stringify(transaction)) as Prisma.InputJsonValue } }
    });
    return transaction;
  });
}

export async function depositToSaving(
  tenantId: string,
  savingId: string,
  data: SavingTransactionInput,
  createdBy: string,
  /** Recorded by a Kolektor (koperasi pasar F4) — see modules/collections/service.ts. */
  collector?: { batchId: string },
  requestKey?: string
) {
  const payload = ["DEPOSIT", savingId, data.amount, data.note ?? null, !!data.cashAtTeller, data.tellerCashSessionId ?? null];
  return postWithRetry(tenantId, createdBy, requestKey, payload, async tx => {
    if (collector) await addCollectorCash(tx, tenantId, collector.batchId, createdBy, data.amount);
    const saving = await tx.saving.findUnique({ where: { id: savingId } });
    if (!saving?.isActive || saving.tenantId !== tenantId) throw notFound("Rekening simpanan tidak ditemukan");

    const tellerCashSessionId = data.cashAtTeller && !collector
      ? await applyTellerCash(tx, tenantId, createdBy, saving.unitId, new Prisma.Decimal(data.amount), data.tellerCashSessionId)
      : undefined;

    const updated = await tx.saving.update({ where: { id: savingId, tenantId }, data: { balance: { increment: data.amount } } });

    const transaction = await tx.savingTransaction.create({
      data: {
        savingId,
        tenantId,
        type: "DEPOSIT",
        amount: data.amount,
        balanceAfter: updated.balance,
        note: data.note,
        createdBy,
        collectionBatchId: collector?.batchId ?? null,
        tellerCashSessionId
      }
    });

    await postSavingTransaction(tx, {
      tenantId,
      unitId: saving.unitId,
      savingTransactionId: transaction.id,
      savingConfigId: saving.savingConfigId,
      kind: "DEPOSIT",
      amount: data.amount,
      entryDate: transaction.createdAt,
      description: "Setoran simpanan",
      viaCollector: !!collector
    });

    await recordAudit(tx, {
      action: "saving.deposit",
      reference: transaction.reference,
      entityType: "Saving",
      entityId: savingId,
      before: { balance: updated.balance.sub(transaction.amount) },
      after: { balance: updated.balance, amount: transaction.amount, transactionId: transaction.id }
    });

    return transaction;
  });
}

export async function withdrawFromSaving(
  tenantId: string,
  savingId: string,
  data: SavingTransactionInput,
  createdBy: string,
  requestKey?: string
) {
  const payload = ["WITHDRAWAL", savingId, data.amount, data.note ?? null, !!data.cashAtTeller, data.tellerCashSessionId ?? null];
  return postWithRetry(tenantId, createdBy, requestKey, payload, async tx => {
    const saving = await tx.saving.findUnique({
      where: { id: savingId },
      include: { savingConfig: true }
    });
    if (!saving || saving.tenantId !== tenantId) throw notFound("Rekening simpanan tidak ditemukan");

    if (!saving.isActive) throw notFound("Rekening simpanan tidak aktif");

    if (Number(saving.balance) < data.amount) {
      throw new AppError(ErrorCode.INSUFFICIENT_BALANCE, "Saldo tidak mencukupi");
    }

    // Simpanan pokok (mandatory principal savings) cannot be withdrawn while
    // the member still has an active loan.
    if (isPokokSavingType(saving.savingConfig.type)) {
      const activeLoan = await tx.loan.findFirst({
        where: { tenantId, memberId: saving.memberId, status: "ACTIVE" }
      });
      if (activeLoan) {
        throw new AppError(
          ErrorCode.CANNOT_WITHDRAW_POKOK,
          "Simpanan pokok tidak dapat ditarik selama masih ada pinjaman aktif"
        );
      }
    }

    const amount = new Prisma.Decimal(data.amount);
    const tellerCashSessionId = data.cashAtTeller
      ? await applyTellerCash(tx, tenantId, createdBy, saving.unitId, amount.neg(), data.tellerCashSessionId)
      : undefined;
    const debited = await tx.saving.updateMany({
      where: { id: savingId, tenantId, balance: { gte: amount } },
      data: { balance: { decrement: amount } }
    });
    if (debited.count !== 1) throw new AppError(ErrorCode.INSUFFICIENT_BALANCE, "Saldo tidak mencukupi");
    const updated = await tx.saving.findUniqueOrThrow({ where: { id: savingId, tenantId }, select: { balance: true } });

    const transaction = await tx.savingTransaction.create({
      data: { savingId, tenantId, type: "WITHDRAWAL", amount, balanceAfter: updated.balance, note: data.note, createdBy, tellerCashSessionId }
    });

    await postSavingTransaction(tx, {
      tenantId,
      unitId: saving.unitId,
      savingTransactionId: transaction.id,
      savingConfigId: saving.savingConfigId,
      kind: "WITHDRAWAL",
      amount: data.amount,
      entryDate: transaction.createdAt,
      description: "Penarikan simpanan"
    });

    await recordAudit(tx, {
      action: "saving.withdraw",
      reference: transaction.reference,
      entityType: "Saving",
      entityId: savingId,
      before: { balance: updated.balance.add(transaction.amount) },
      after: { balance: updated.balance, amount: transaction.amount, transactionId: transaction.id }
    });

    return transaction;
  });
}

/** Cross-module dependency: Loans requires this before issuing a loan. */
export async function hasPokokSaving(tenantId: string, memberId: string): Promise<boolean> {
  const count = await db.saving.count({
    where: { tenantId, memberId, isActive: true, savingConfig: { type: { in: [...POKOK_SAVING_TYPES] } } }
  });
  return count > 0;
}

export { runDailySavingInterestAccrual } from "./daily-interest.js";
