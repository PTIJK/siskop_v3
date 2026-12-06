import { endOfMonth, format, startOfMonth, subMonths } from "date-fns";
import { Prisma } from "@prisma/client";
import type {
  BmppBorrower,
  CapitalDashboard,
  ChartPoint,
  DashboardFinances,
  DashboardSummary,
  GrowthPoint,
  LoanQualityDashboard,
  PasarDashboard
} from "@siskop/types";
import { db } from "../../lib/db.js";
import { activeLoansSql, outstandingPrincipalSql } from "../../lib/loan-portfolio.js";
import { businessDate, endOfBusinessDay, startOfBusinessDay } from "../../lib/operating-calendar.js";
import { MODAL_DISETOR_AUDIT_THRESHOLD_RP, REGULATORY_CAPS, classifyKsp } from "../../lib/regulatory-config.js";
import { getModalSendiri, getModalSendiriAtDates, getTotalAset, komposisiModalSendiri } from "../reports/capital-service.js";
import { getCashEquivalentBalance, getLaporanHasilUsaha } from "../reports/regulatory-service.js";

const ZERO = new Prisma.Decimal(0);
const EQUITY_SAVING_TYPES = ["POKOK", "WAJIB", "POKOK_WAJIB"] as const;
const KOL_ORDER = ["LANCAR", "DALAM_PERHATIAN", "KURANG_LANCAR", "DIRAGUKAN", "MACET"] as const;
const NPL_KOL = new Set<string>(["KURANG_LANCAR", "DIRAGUKAN", "MACET"]);
/** Pasal 63(6): one member's pokok + wajib may be at most 20% of Modal Sendiri. */
const MEMBER_CAPITAL_CONCENTRATION_PCT = 20;
const TOP_N = 5;

/** part / whole × 100 to 2 decimals, or null when whole is 0. */
function pct(part: Prisma.Decimal, whole: Prisma.Decimal): string | null {
  return whole.isZero() ? null : part.div(whole).mul(100).toFixed(2);
}

/**
 * `unitId` narrows every figure to one unit (members through their unit
 * membership, payments and savings transactions through their loan/saving);
 * omitted = consolidated (CLAUDE.md rule 2b). The route resolves and
 * access-checks it before it gets here.
 */
function scope(unitId?: string) {
  return {
    saving: unitId ? { unitId } : {},
    loan: unitId ? { unitId } : {},
    member: unitId ? { memberships: { some: { unitId } } } : {}
  };
}

export async function getDashboardSummary(tenantId: string, unitId?: string): Promise<DashboardSummary> {
  const s = scope(unitId);
  const now = new Date();
  const lastMonth = subMonths(now, 1);
  const currentStart = new Date(startOfBusinessDay(now).getTime() - 29 * 86_400_000);
  const previousStart = new Date(currentStart.getTime() - 30 * 86_400_000);
  const countTransactingMembers = (gte: Date, lt: Date) => db.member.count({
    where: { tenantId, isActive: true, ...s.member, OR: [
      { savings: { some: { tenantId, ...s.saving, transactions: { some: {
        tenantId, type: { in: ["DEPOSIT", "WITHDRAWAL"] }, createdAt: { gte, lt }
      } } } } },
      { loans: { some: { tenantId, ...s.loan, OR: [
        { disbursedAt: { gte, lt } },
        { payments: { some: { tenantId, paidAt: { gte, lt } } } }
      ] } } }
    ] }
  });
  const [totalSavings, savingsEquity, totalActiveLoans, memberCount, monthlyPayments, overdueCount, previousMembers, lastMonthPayments, tenant, currentActivity, previousActivity] =
    await Promise.all([
      db.saving.aggregate({ where: { tenantId, isActive: true, ...s.saving }, _sum: { balance: true } }),
      db.saving.aggregate({
        where: { tenantId, isActive: true, ...s.saving, savingConfig: { type: { in: [...EQUITY_SAVING_TYPES] } } },
        _sum: { balance: true }
      }),
      db.loan.aggregate({ where: { tenantId, status: "ACTIVE", ...s.loan }, _sum: { remainingAmount: true } }),
      db.member.count({ where: { tenantId, isActive: true, ...s.member } }),
      db.loanPayment.aggregate({
        where: { tenantId, paidAt: { gte: startOfMonth(now), lte: endOfMonth(now) }, ...(unitId ? { loan: { unitId } } : {}) },
        _sum: { amount: true }
      }),
      // Only the worst KOL bucket (MACET), not every non-LANCAR loan — matches
      // the pre-rescaffold system exactly (loans.getOverdue casts a wider net).
      db.loan.count({ where: { tenantId, status: "ACTIVE", kolCategory: "MACET", ...s.loan } }),
      // Rebuilt from createdAt: members who have left since aren't known, so this
      // counts today's active members who had already joined a month ago.
      db.member.count({ where: { tenantId, isActive: true, createdAt: { lt: startOfMonth(now) }, ...s.member } }),
      db.loanPayment.aggregate({
        where: {
          tenantId,
          paidAt: { gte: startOfMonth(lastMonth), lte: endOfMonth(lastMonth) },
          ...(unitId ? { loan: { unitId } } : {})
        },
        _sum: { amount: true }
      }),
      db.tenant.findUnique({ where: { id: tenantId }, select: { odsVerifiedAt: true, jatimVerifiedAt: true } }),
      countTransactingMembers(currentStart, now),
      countTransactingMembers(previousStart, currentStart)
    ]);

  const total = totalSavings._sum.balance ?? ZERO;
  const equity = savingsEquity._sum.balance ?? ZERO;
  return {
    odsVerifiedAt: tenant?.odsVerifiedAt?.toISOString() ?? null,
    jatimVerifiedAt: tenant?.jatimVerifiedAt?.toISOString() ?? null,
    totalSavings: total.toString(),
    savingsEquity: equity.toString(),
    savingsLiability: total.sub(equity).toString(),
    totalActiveLoans: (totalActiveLoans._sum.remainingAmount ?? 0).toString(),
    memberCount,
    memberActivity: { current: currentActivity, previous: previousActivity },
    monthlyPayments: (monthlyPayments._sum.amount ?? 0).toString(),
    overdueCount,
    previous: { memberCount: previousMembers, monthlyPayments: (lastMonthPayments._sum.amount ?? 0).toString() }
  };
}

export async function getDashboardFinances(tenantId: string, unitId?: string): Promise<DashboardFinances> {
  const now = new Date();
  const throughToday = endOfBusinessDay(now);
  const yearStart = startOfBusinessDay(new Date(Date.UTC(businessDate(now).getUTCFullYear(), 0, 1)));
  const [cashBalance, income, capital] = await Promise.all([
    getCashEquivalentBalance(tenantId, throughToday, unitId),
    getLaporanHasilUsaha(tenantId, yearStart, throughToday, unitId),
    getModalSendiri(tenantId, throughToday, unitId)
  ]);
  return {
    cashBalance,
    yearToDateSurplus: income.shuBerjalan,
    yearToDateIncome: income.pendapatan.total,
    yearToDateExpenses: income.beban.total,
    riskReserve: capital.byClass.CADANGAN_RISIKO.toString()
  };
}

/**
 * One query for a whole chart: sums `amountCol` per month bucket. Month bounds are
 * computed here (server time zone, same as before) and passed in, so buckets match
 * the old per-month aggregates exactly. Table/column names are constants, never input.
 */
async function monthlySums(
  tenantId: string,
  months: number,
  table: "Loan" | "LoanPayment",
  dateCol: "disbursedAt" | "paidAt",
  amountCol: "principalAmount" | "amount"
): Promise<ChartPoint[]> {
  const now = new Date();
  const dates = Array.from({ length: months }, (_, idx) => subMonths(now, months - 1 - idx));
  const starts = dates.map((d) => startOfMonth(d).toISOString());
  const ends = dates.map((d) => endOfMonth(d).toISOString());

  const rows = await db.$queryRaw<{ idx: number; total: string }[]>`
    SELECT b.idx::int AS idx, COALESCE(SUM(t.${Prisma.raw(`"${amountCol}"`)}), 0)::text AS total
    FROM unnest(${starts}::text[], ${ends}::text[]) WITH ORDINALITY AS b(s, e, idx)
    LEFT JOIN ${Prisma.raw(`"${table}"`)} t
      ON t."tenantId" = ${tenantId}
     AND t.${Prisma.raw(`"${dateCol}"`)} >= (b.s::timestamptz AT TIME ZONE 'UTC')
     AND t.${Prisma.raw(`"${dateCol}"`)} <= (b.e::timestamptz AT TIME ZONE 'UTC')
    GROUP BY b.idx
    ORDER BY b.idx`;

  const totals = new Map(rows.map((r) => [r.idx, r.total]));
  return dates.map((date, i) => ({
    month: format(date, "MMM yyyy"),
    value: new Prisma.Decimal(totals.get(i + 1) ?? 0).toString()
  }));
}

export function getLoanChart(tenantId: string, months: number): Promise<ChartPoint[]> {
  return monthlySums(tenantId, months, "Loan", "disbursedAt", "principalAmount");
}

export function getPaymentChart(tenantId: string, months: number): Promise<ChartPoint[]> {
  return monthlySums(tenantId, months, "LoanPayment", "paidAt", "amount");
}

// ── Permodalan (Permenkop UKM 8/2023, 2/2024) ────────────────────────────────

export async function getCapitalDashboard(tenantId: string, unitId?: string): Promise<CapitalDashboard> {
  const s = scope(unitId);
  const now = new Date();
  const monthEnds = [...Array.from({ length: 11 }, (_, i) => endOfMonth(subMonths(now, 11 - i))), now];

  const [totalAset, memberCount, hasKspUnit, trend, loanGroups] = await Promise.all([
    getTotalAset(tenantId, now, unitId),
    db.member.count({ where: { tenantId, isActive: true, ...s.member } }),
    db.cooperativeUnit.count({ where: { tenantId, type: "KSP", isActive: true } }),
    getModalSendiriAtDates(tenantId, monthEnds, unitId),
    db.loan.groupBy({
      by: ["memberId"],
      where: { tenantId, status: "ACTIVE", ...s.loan },
      _sum: { principalAmount: true }
    })
  ]);
  const modalSendiri = trend[trend.length - 1]!;
  const ms = modalSendiri.total;
  const concentrationFloor = ms.mul(MEMBER_CAPITAL_CONCENTRATION_PCT).div(100);
  const concentratedGroups = ms.isZero() ? [] : await db.saving.groupBy({
    by: ["memberId"],
    where: { tenantId, isActive: true, ...s.saving, savingConfig: { type: { in: [...EQUITY_SAVING_TYPES] } } },
    _sum: { balance: true },
    having: { balance: { _sum: { gt: concentrationFloor } } }
  });

  const members = await db.member.findMany({
    where: { tenantId, id: { in: [...new Set([...loanGroups, ...concentratedGroups].map((g) => g.memberId))] } },
    select: { id: true, fullName: true, isPengurus: true, isPengawas: true }
  });
  const memberById = new Map(members.map((m) => [m.id, m]));

  const borrowers: BmppBorrower[] = loanGroups.map((g) => {
    const member = memberById.get(g.memberId);
    const isRelatedParty = Boolean(member?.isPengurus || member?.isPengawas);
    const limitPct = isRelatedParty
      ? REGULATORY_CAPS.RELATED_PARTY_LOAN_CONCENTRATION_PCT
      : REGULATORY_CAPS.NON_RELATED_PARTY_LOAN_CONCENTRATION_PCT;
    const principal = g._sum.principalAmount ?? ZERO;
    const limit = ms.mul(limitPct).div(100);
    return {
      memberId: g.memberId,
      memberName: member?.fullName ?? "-",
      isRelatedParty,
      principal: principal.toString(),
      limitPct,
      limit: limit.toString(),
      usagePct: pct(principal, limit)
    };
  });
  // Closest to its own limit first; without Modal Sendiri, simply the largest exposure.
  borrowers.sort((a, b) =>
    a.usagePct !== null && b.usagePct !== null
      ? Number(b.usagePct) - Number(a.usagePct)
      : new Prisma.Decimal(b.principal).cmp(a.principal)
  );

  const konsentrasiSimpanan = concentratedGroups
    .map((g) => ({ memberId: g.memberId, amount: g._sum.balance ?? ZERO }))
    .sort((a, b) => b.amount.cmp(a.amount))
    .map((g) => ({
      memberId: g.memberId,
      memberName: memberById.get(g.memberId)?.fullName ?? "-",
      amount: g.amount.toString(),
      pctOfModalSendiri: g.amount.div(ms).mul(100).toFixed(2)
    }));

  return {
    modalSendiri: ms.toString(),
    komposisi: komposisiModalSendiri(modalSendiri),
    penyesuaianSaldoAwal: modalSendiri.adjustment.toString(),
    trend: trend.map((m, i) => ({ month: format(monthEnds[i]!, "MMM yyyy"), value: m.total.toString() })),
    totalAset: totalAset.toString(),
    rasioModalSendiriAset: pct(ms, totalAset),
    audit: {
      threshold: MODAL_DISETOR_AUDIT_THRESHOLD_RP.toString(),
      progressPct: ms.div(MODAL_DISETOR_AUDIT_THRESHOLD_RP).mul(100).toFixed(2),
      reached: ms.gte(MODAL_DISETOR_AUDIT_THRESHOLD_RP),
      applies: hasKspUnit > 0
    },
    klasifikasi: classifyKsp({ members: memberCount, modalSendiri: ms, aset: totalAset }),
    bmpp: { topBorrowers: borrowers.slice(0, TOP_N) },
    konsentrasiSimpanan
  };
}

// ── Kualitas pinjaman ────────────────────────────────────────────────────────

export async function getLoanQualityDashboard(tenantId: string, unitId?: string): Promise<LoanQualityDashboard> {
  const s = scope(unitId);
  const outstanding = outstandingPrincipalSql(tenantId);
  const loanScope = activeLoansSql(tenantId, unitId);
  const [byKolRows, liability, topOverdue, products] = await Promise.all([
    db.$queryRaw<{ kolCategory: string; count: number; outstanding: Prisma.Decimal }[]>`
      SELECT l."kolCategory"::text, COUNT(*)::int AS count, SUM(${outstanding}) AS outstanding
      FROM "Loan" l WHERE ${loanScope} GROUP BY l."kolCategory"
    `,
    db.saving.aggregate({
      where: { tenantId, isActive: true, ...s.saving, savingConfig: { type: { notIn: [...EQUITY_SAVING_TYPES] } } },
      _sum: { balance: true }
    }),
    db.$queryRaw<{
      id: string;
      memberName: string;
      kolCategory: LoanQualityDashboard["topOverdue"][number]["kolCategory"];
      outstanding: Prisma.Decimal;
    }[]>`
      SELECT l."id", l."kolCategory"::text, m."fullName" AS "memberName", ${outstanding} AS outstanding
      FROM "Loan" l JOIN "Member" m ON m."id" = l."memberId" AND m."tenantId" = l."tenantId"
      WHERE ${loanScope} AND l."kolCategory" <> 'LANCAR'
      ORDER BY outstanding DESC, l."id"
      LIMIT ${TOP_N}
    `,
    db.$queryRaw<{ id: string; name: string; outstanding: Prisma.Decimal }[]>`
      SELECT c.id, c.name, SUM(${outstanding}) AS outstanding
      FROM "Loan" l JOIN "LoanConfig" c ON c.id = l."loanConfigId" AND c."tenantId" = l."tenantId"
      WHERE ${loanScope} AND l."kolCategory" IN ('KURANG_LANCAR', 'DIRAGUKAN', 'MACET')
      GROUP BY c.id ORDER BY outstanding DESC, c.id LIMIT ${TOP_N}
    `
  ]);

  const rowByKol = new Map(byKolRows.map((r) => [r.kolCategory, r]));
  const byKol = KOL_ORDER.map((category) => {
    const row = rowByKol.get(category);
    return { category, count: row?.count ?? 0, outstanding: (row?.outstanding ?? ZERO).toDecimalPlaces(2).toString() };
  });
  const totalOutstanding = byKolRows.reduce((sum, row) => sum.add(row.outstanding), ZERO);
  const npl = byKolRows.filter(row => NPL_KOL.has(row.kolCategory)).reduce((sum, row) => sum.add(row.outstanding), ZERO);

  return {
    totalOutstanding: totalOutstanding.toDecimalPlaces(2).toString(),
    byKol,
    nplRatio: pct(npl, totalOutstanding),
    nplBreakdown: products.map(({ id, name, outstanding }) => ({ dimension: "product", id, name, outstanding: outstanding.toFixed(2) })),
    ldr: pct(totalOutstanding, liability._sum.balance ?? ZERO),
    topOverdue: topOverdue.map((l) => ({
      loanId: l.id,
      memberName: l.memberName,
      kolCategory: l.kolCategory,
      outstanding: l.outstanding.toDecimalPlaces(2).toString()
    }))
  };
}

// ── Koperasi pasar plan F7 — dashboard widgets ───────────────────────────────

export async function getPasarDashboard(tenantId: string): Promise<PasarDashboard> {
  const today = businessDate();
  const [todayBatches, submittedCount, overdueInstallments, overdueCharges] = await Promise.all([
    db.collectionBatch.aggregate({ where: { tenantId, businessDate: today }, _sum: { expectedTotal: true } }),
    db.collectionBatch.count({ where: { tenantId, status: "SUBMITTED" } }),
    db.loanInstallment.aggregate({
      where: { tenantId, status: { not: "PAID" }, dueDate: { lt: today }, loan: { status: "ACTIVE" } },
      _sum: { principalDue: true, interestDue: true, principalPaid: true, interestPaid: true }
    }),
    db.charge.aggregate({
      where: { tenantId, status: { not: "PAID" }, dueDate: { lt: today } },
      _sum: { amount: true, paidAmount: true }
    })
  ]);

  const loanTunggakan = (overdueInstallments._sum.principalDue ?? ZERO)
    .plus(overdueInstallments._sum.interestDue ?? ZERO)
    .sub(overdueInstallments._sum.principalPaid ?? ZERO)
    .sub(overdueInstallments._sum.interestPaid ?? ZERO);
  const chargeTunggakan = (overdueCharges._sum.amount ?? ZERO).sub(overdueCharges._sum.paidAmount ?? ZERO);

  return {
    setoranHariIni: (todayBatches._sum.expectedTotal ?? ZERO).toString(),
    batchBelumDiverifikasi: submittedCount,
    totalTunggakan: loanTunggakan.add(chargeTunggakan).toString()
  };
}

// ── Pertumbuhan ──────────────────────────────────────────────────────────────

export async function getGrowthDashboard(tenantId: string, unitId?: string): Promise<GrowthPoint[]> {
  const now = new Date();
  const months = Array.from({ length: 12 }, (_, i) => subMonths(now, 11 - i));
  const periods = Prisma.sql`WITH periods (idx, start_at, end_at) AS (VALUES ${Prisma.join(
    months.map((date, index) => Prisma.sql`(${index}::int, (${startOfMonth(date).toISOString()}::timestamptz AT TIME ZONE 'UTC'), (${endOfMonth(date).toISOString()}::timestamptz AT TIME ZONE 'UTC'))`)
  )})`;

  // Every raw query carries an explicit tenant filter; unit filters follow the Prisma relations.
  const [members, flows, loans, payments] = await Promise.all([
    db.$queryRaw<Array<{ idx: number; total: number }>>(Prisma.sql`${periods}
      SELECT p.idx, count(*)::int AS total FROM periods p
      JOIN "Member" m ON m."createdAt" >= p.start_at AND m."createdAt" <= p.end_at
        AND m."tenantId" = ${tenantId}
        ${unitId ? Prisma.sql`AND EXISTS (SELECT 1 FROM "UnitMembership" u WHERE u."memberId" = m.id AND u."unitId" = ${unitId})` : Prisma.empty}
      GROUP BY p.idx`),
    db.$queryRaw<Array<{ idx: number; total: Prisma.Decimal }>>(Prisma.sql`${periods}
      SELECT p.idx, sum(CASE WHEN t.type = 'WITHDRAWAL' THEN -t.amount ELSE t.amount END) AS total FROM periods p
      JOIN "SavingTransaction" t ON t."createdAt" >= p.start_at AND t."createdAt" <= p.end_at
        AND t."tenantId" = ${tenantId}
        ${unitId ? Prisma.sql`AND EXISTS (SELECT 1 FROM "Saving" s WHERE s.id = t."savingId" AND s."tenantId" = ${tenantId} AND s."unitId" = ${unitId})` : Prisma.empty}
      GROUP BY p.idx`),
    db.$queryRaw<Array<{ idx: number; total: Prisma.Decimal }>>(Prisma.sql`${periods}
      SELECT p.idx, sum(l."principalAmount") AS total FROM periods p
      JOIN "Loan" l ON l."disbursedAt" >= p.start_at AND l."disbursedAt" <= p.end_at
        AND l."tenantId" = ${tenantId} ${unitId ? Prisma.sql`AND l."unitId" = ${unitId}` : Prisma.empty}
      GROUP BY p.idx`),
    db.$queryRaw<Array<{ idx: number; total: Prisma.Decimal }>>(Prisma.sql`${periods}
      SELECT p.idx, sum(t.amount) AS total FROM periods p
      JOIN "LoanPayment" t ON t."paidAt" >= p.start_at AND t."paidAt" <= p.end_at
        AND t."tenantId" = ${tenantId}
        ${unitId ? Prisma.sql`AND EXISTS (SELECT 1 FROM "Loan" l WHERE l.id = t."loanId" AND l."tenantId" = ${tenantId} AND l."unitId" = ${unitId})` : Prisma.empty}
      GROUP BY p.idx`)
  ]);
  return months.map((date, index) => ({
    month: format(date, "MMM yyyy"),
    newMembers: members.find((row) => row.idx === index)?.total ?? 0,
    savingsNetFlow: (flows.find((row) => row.idx === index)?.total ?? ZERO).toString(),
    disbursement: (loans.find((row) => row.idx === index)?.total ?? ZERO).toString(),
    repayment: (payments.find((row) => row.idx === index)?.total ?? ZERO).toString()
  }));
}
