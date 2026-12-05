import { Prisma, type CalkSection, type EquityClass } from "@prisma/client";
import { db } from "../../lib/db.js";
import { validationError } from "../../lib/errors.js";
import { splitLoanPayment, splitPrincipalAndInterest } from "../../lib/journal.js";
import { businessDate, dateKey } from "../../lib/operating-calendar.js";
import { MODAL_DISETOR_AUDIT_THRESHOLD_RP, MODAL_SENDIRI_CLASSES } from "../../lib/regulatory-config.js";
import {
  accountLevels,
  isContraAccount,
  normalBalanceAmount,
  orderDepthFirst,
  reportContribution,
  rollUpSums,
  type DebitCredit
} from "../../lib/account-tree.js";
import { EQUITY_CLASS_ORDER, getModalSendiri, komposisiModalSendiri } from "./capital-service.js";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Renders a period boundary as its Asia/Jakarta calendar-day string. Boundary
 * instants here are shifted off UTC midnight (`startOfBusinessDay`,
 * `endOfBusinessDay`, or a `-1ms` "day before") so a raw `toISOString().split
 * ("T")[0]` would echo the wrong calendar day for part of the UTC day; this
 * re-derives the Jakarta day the instant actually belongs to.
 */
function periodDate(d: Date): string {
  return dateKey(businessDate(d));
}

export const CALK_SECTIONS: CalkSection[] = ["UMUM", "DASAR_PENYUSUNAN", "KEBIJAKAN_AKUNTANSI", "INFORMASI_TAMBAHAN"];

type AccountSums = DebitCredit;

const D = (n: Prisma.Decimal.Value) => new Prisma.Decimal(n);
/** Decimal -> the string shape the reports have always returned ("500000", "100.5"). */
const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2).toString();

/**
 * `unitId` narrows the ledger to one unit's entries; omitted = every entry of the
 * tenant, unit-less ones included (CLAUDE.md rule 2b: consolidated = no filter).
 */
async function getAccountSumsAsOf(tenantId: string, accountIds: string[] | undefined, cutoff: Date, unitId?: string) {
  const sums = await db.journalLine.groupBy({
    by: ["accountId"],
    where: {
      tenantId,
      ...(accountIds ? { accountId: { in: accountIds } } : {}),
      journalEntry: { entryDate: { lte: cutoff }, ...(unitId ? { unitId } : {}) }
    },
    _sum: { debit: true, credit: true }
  });
  return new Map<string, AccountSums>(
    sums.map((s) => [s.accountId, { debit: D(s._sum.debit ?? 0), credit: D(s._sum.credit ?? 0) }])
  );
}

export async function getCashEquivalentBalance(tenantId: string, cutoff: Date, unitId?: string): Promise<string | null> {
  const accounts = await db.account.findMany({
    where: { tenantId, isCashEquivalent: true, isHeader: false },
    select: { id: true }
  });
  if (!accounts.length) return null;
  const balances = await getAccountSumsAsOf(tenantId, accounts.map(({ id }) => id), cutoff, unitId);
  return money([...balances.values()].reduce((total, { debit, credit }) => total.plus(debit).minus(credit), D(0)));
}

async function getAccountSumsInPeriod(tenantId: string, accountIds: string[], from: Date, to: Date, unitId?: string) {
  const sums = await db.journalLine.groupBy({
    by: ["accountId"],
    where: {
      tenantId,
      accountId: { in: accountIds },
      // Closing entries (Tutup Buku) move the year's result into equity; the income statement
      // must keep showing the activity itself, so they are left out of a period movement.
      journalEntry: { entryDate: { gte: from, lte: to }, entryType: { not: "PENUTUP" }, ...(unitId ? { unitId } : {}) }
    },
    _sum: { debit: true, credit: true }
  });
  return new Map<string, AccountSums>(
    sums.map((s) => [s.accountId, { debit: D(s._sum.debit ?? 0), credit: D(s._sum.credit ?? 0) }])
  );
}

interface SavingsBreakdown {
  total: number;
  /** POKOK + WAJIB — "Simpanan Pokok/SW" on the RAT distribution report. */
  pokokWajib: number;
  sukarela: number;
}

/**
 * Reconstructs a member's savings balance as of a past date by taking each of
 * their saving accounts' current balance and undoing every transaction that
 * happened after that date, split by SavingConfig.type so the SHU distribution
 * report can attribute jasaSimpanan to a "Pokok/SW" vs "Sukarela" column.
 * SISKOP doesn't keep daily balance snapshots, so this is exact for the two
 * endpoints of a period (from/to) but "average balance during the period" is
 * then approximated as the mean of those two points rather than a true daily
 * time-weighted average — documented simplification, ported as-is from the
 * pre-rescaffold system (Design Spec 2026-07-22-pelaporan-regulasi §6.4).
 *
 * `unitId` (Day 4 KSU spike) is an optional narrowing filter, added so
 * modules/ksu/service.ts#getMemberUnitStatement can reuse this exact
 * calculation restricted to one CooperativeUnit's Saving rows — every
 * existing caller omits it and gets byte-for-byte the prior (tenant+member,
 * every unit) behavior.
 */
export async function memberSavingsBreakdownAsOf(
  tenantId: string,
  memberId: string,
  date: Date,
  unitId?: string
): Promise<SavingsBreakdown> {
  const savings = await db.saving.findMany({
    where: { tenantId, memberId, ...(unitId ? { unitId } : {}) },
    select: { id: true, balance: true, savingConfig: { select: { type: true } } }
  });
  if (savings.length === 0) return { total: 0, pokokWajib: 0, sukarela: 0 };

  const futureTxns = await db.savingTransaction.findMany({
    where: { tenantId, savingId: { in: savings.map((s) => s.id) }, createdAt: { gt: date } },
    select: { savingId: true, type: true, amount: true }
  });
  const adjustmentBySaving = new Map<string, number>();
  for (const t of futureTxns) {
    // WITHDRAWAL is the only balance-decreasing type; undoing it means adding
    // it back. Everything else (DEPOSIT, and the scheduler's INTEREST credit)
    // increased the balance, so undoing it subtracts — an explicit WITHDRAWAL
    // check, not a DEPOSIT one, so a future transaction type defaults safely.
    const delta = t.type === "WITHDRAWAL" ? Number(t.amount) : -Number(t.amount);
    adjustmentBySaving.set(t.savingId, (adjustmentBySaving.get(t.savingId) ?? 0) + delta);
  }

  let total = 0;
  let pokokWajib = 0;
  let sukarela = 0;
  for (const s of savings) {
    const balance = Number(s.balance) + (adjustmentBySaving.get(s.id) ?? 0);
    total += balance;
    if (s.savingConfig.type === "SUKARELA") sukarela += balance;
    else pokokWajib += balance; // POKOK or WAJIB
  }
  return { total: round2(total), pokokWajib: round2(pokokWajib), sukarela: round2(sukarela) };
}

/**
 * One member's total interest paid within [from, to], via the same
 * `splitPrincipalAndInterest` flat-ratio approximation getShuDistribution
 * applies to every member's LoanPayments (see that function's own comment)
 * — re-derived from LoanPayment rows directly, not read off JournalLine.
 *
 * Day 4 KSU spike: extracted as its own single-member, optionally
 * unit-scoped function (rather than reusing getShuDistribution's internal
 * tenant-wide `interestByMember` loop, which computes every member's total
 * in one pass purely as a bulk-query optimization) so
 * modules/ksu/service.ts#getMemberUnitStatement can ask for just one
 * member's interest paid, restricted to one CooperativeUnit's Loan rows,
 * without needing that whole-tenant loop exposed. `unitId` omitted matches
 * the tenant-wide, every-unit figure getShuDistribution computes internally.
 */
export async function getMemberInterestPaidInPeriod(
  tenantId: string,
  memberId: string,
  from: Date,
  to: Date,
  unitId?: string
): Promise<number> {
  const payments = await db.loanPayment.findMany({
    where: {
      tenantId,
      paidAt: { gte: from, lte: to },
      loan: { memberId, ...(unitId ? { unitId } : {}) }
    },
    select: { amount: true, loan: { select: { principalAmount: true, totalAmount: true } } }
  });

  return round2(
    payments.reduce((sum, p) => {
      const { interest } = splitPrincipalAndInterest(Number(p.amount), Number(p.loan.principalAmount), Number(p.loan.totalAmount));
      return sum + interest;
    }, 0)
  );
}

/**
 * Neraca (Balance Sheet) — Design Spec 2026-07-22-pelaporan-regulasi §6.1.
 * Balances are cumulative from ledger inception through `asOfDate`, sign-adjusted
 * by each account's normalBalance. No closing entries exist for PENDAPATAN/BEBAN
 * (that's the Laporan Hasil Usaha side, deliberately read-only — see
 * getLaporanHasilUsaha), so current-period net income is folded into EKUITAS as
 * a computed "SHU Tahun Berjalan (Belum Ditutup)" line — this is what makes
 * ASET = KEWAJIBAN + EKUITAS hold as an arithmetic property of a balanced trial
 * balance.
 */
export async function getNeraca(tenantId: string, asOfDate: Date, unitId?: string) {
  const [accounts, ownSums] = await Promise.all([
    db.account.findMany({ where: { tenantId }, orderBy: { code: "asc" } }),
    getAccountSumsAsOf(tenantId, undefined, asOfDate, unitId)
  ]);

  const zero: AccountSums = { debit: D(0), credit: D(0) };
  const rolled = rollUpSums(accounts, ownSums);
  const levels = accountLevels(accounts);

  // What an account adds to its section: its own postings only, contra accounts negated.
  // A header's children already carry their postings, so a header never adds its rolled-up
  // figure to a total (it would count twice); it only displays it.
  const ownContribution = (a: (typeof accounts)[number]) =>
    reportContribution(a.category, a.normalBalance, normalBalanceAmount(a.normalBalance, ownSums.get(a.id) ?? zero));
  const displayBalance = (a: (typeof accounts)[number]) => {
    const sums = a.isHeader ? (rolled.get(a.id) ?? zero) : (ownSums.get(a.id) ?? zero);
    return reportContribution(a.category, a.normalBalance, normalBalanceAmount(a.normalBalance, sums));
  };

  const buildSection = (category: string) => {
    const inCategory = accounts.filter((a) => a.category === category);
    const items = orderDepthFirst(inCategory).map((a) => ({
      accountId: a.id as string | null,
      code: a.code as string | null,
      name: a.name,
      balance: money(displayBalance(a)),
      isComputed: false,
      equityClass: a.equityClass,
      level: levels.get(a.id) ?? 1,
      parentId: a.parentId,
      isHeader: a.isHeader,
      isContra: isContraAccount(a.category, a.normalBalance)
    }));
    const total = inCategory.reduce((sum, a) => sum.plus(ownContribution(a)), D(0));
    return { items, total };
  };

  const aset = buildSection("ASET");
  const kewajiban = buildSection("KEWAJIBAN");
  const ekuitas = buildSection("EKUITAS");

  const sumCategory = (category: string) =>
    accounts.filter((a) => a.category === category).reduce((sum, a) => sum.plus(ownContribution(a)), D(0));
  const shuBerjalanBelumDitutup = sumCategory("PENDAPATAN").minus(sumCategory("BEBAN")).toDecimalPlaces(2);

  // Lampiran order (EQUITY_CLASS_ORDER), unclassified accounts last; stable, so
  // accounts of one class keep their code order.
  const classRank = (c: EquityClass | null) => (c === null ? EQUITY_CLASS_ORDER.length : EQUITY_CLASS_ORDER.indexOf(c));
  const ekuitasItems = [
    ...[...ekuitas.items].sort((a, b) => classRank(a.equityClass) - classRank(b.equityClass)),
    {
      accountId: null,
      code: null,
      name: "SHU Tahun Berjalan (Belum Ditutup — Dihitung Otomatis)",
      balance: money(shuBerjalanBelumDitutup),
      isComputed: true,
      equityClass: "SHU" as EquityClass,
      level: 1,
      parentId: null,
      isHeader: false,
      isContra: false
    }
  ];
  const modalSendiri = ekuitas.items
    .filter((i) => !i.isHeader && i.equityClass !== null && MODAL_SENDIRI_CLASSES.includes(i.equityClass))
    .reduce((sum, i) => sum.add(i.balance), new Prisma.Decimal(0));
  const ekuitasTotal = ekuitas.total.plus(shuBerjalanBelumDitutup).toDecimalPlaces(2);
  const totalKewajibanDanEkuitas = kewajiban.total.plus(ekuitasTotal).toDecimalPlaces(2);

  return {
    asOfDate: periodDate(asOfDate),
    aset: { items: aset.items, total: money(aset.total) },
    kewajiban: { items: kewajiban.items, total: money(kewajiban.total) },
    ekuitas: { items: ekuitasItems, total: money(ekuitasTotal) },
    totalKewajibanDanEkuitas: money(totalKewajibanDanEkuitas),
    balanced: aset.total.minus(totalKewajibanDanEkuitas).abs().lessThan(0.01),
    modalSendiri: modalSendiri.toString()
  };
}

/**
 * Laporan Arus Kas (Cash Flow Statement, direct method) — Design Spec §6.3.
 * Groups JournalLines touching accounts marked `isCashEquivalent` into Operasi/
 * Investasi/Pendanaan. SAVING_TRANSACTION/LOAN_PAYMENT/LOAN_DISBURSEMENT are
 * always Operasi (a KSP's lending/savings activity is its core operation), and
 * so are POS_SALE/MEMBER_CREDIT_REPAYMENT/STOCK_MOVEMENT (a Toko unit's own trading).
 * MANUAL entries are classified by the category of their non-cash counter-
 * account: ASET counter -> Investasi, EKUITAS counter -> Pendanaan, otherwise
 * Operasi. Documented assumption, not spec-literal.
 */
export async function getArusKas(tenantId: string, from: Date, to: Date, unitId?: string) {
  const cashAccounts = await db.account.findMany({ where: { tenantId, isCashEquivalent: true } });
  const cashAccountIds = cashAccounts.map((a) => a.id);
  const periode = { from: periodDate(from), to: periodDate(to) };

  if (cashAccountIds.length === 0) {
    const zero = { rincian: [] as Array<{ label: string; amount: string }>, total: "0" };
    return {
      periode,
      saldoKasAwal: "0",
      aktivitasOperasi: zero,
      aktivitasInvestasi: zero,
      aktivitasPendanaan: zero,
      kenaikanPenurunanKasBersih: "0",
      saldoKasAkhir: "0",
      saldoKasAkhirAktual: "0",
      balanced: true,
      catatan: "Belum ada akun yang ditandai sebagai kas & setara kas (lihat Konfigurasi > Chart of Accounts)"
    };
  }

  const dayBeforeFrom = new Date(from.getTime() - 1);

  const [openingSums, periodLines, closingSums] = await Promise.all([
    getAccountSumsAsOf(tenantId, cashAccountIds, dayBeforeFrom, unitId),
    db.journalLine.findMany({
      where: {
        tenantId,
        accountId: { in: cashAccountIds },
        journalEntry: { entryDate: { gte: from, lte: to }, ...(unitId ? { unitId } : {}) }
      },
      include: { journalEntry: { include: { lines: { include: { account: true } } } } }
    }),
    getAccountSumsAsOf(tenantId, cashAccountIds, to, unitId)
  ]);

  const sumBalances = (sums: Map<string, AccountSums>) =>
    round2(Array.from(sums.values()).reduce((sum, s) => sum + s.debit.minus(s.credit).toNumber(), 0));

  const saldoKasAwal = sumBalances(openingSums);
  const saldoKasAkhirAktual = sumBalances(closingSums);

  const sectionTotals: Record<"OPERASI" | "INVESTASI" | "PENDANAAN", Map<string, number>> = {
    OPERASI: new Map(),
    INVESTASI: new Map(),
    PENDANAAN: new Map()
  };

  const sectionLabel = (sourceType: string): string => {
    switch (sourceType) {
      case "SAVING_TRANSACTION":
        return "Setoran/Penarikan Simpanan Anggota";
      case "LOAN_PAYMENT":
        return "Penerimaan Angsuran Pinjaman";
      case "LOAN_DISBURSEMENT":
        return "Pencairan Pinjaman ke Anggota";
      case "POS_SALE":
        return "Penerimaan Penjualan Toko";
      case "MEMBER_CREDIT_REPAYMENT":
        return "Pelunasan Kredit Anggota (Toko)";
      case "STOCK_MOVEMENT":
        return "Pembelian Persediaan Toko";
      default:
        return "Transaksi Manual Lainnya";
    }
  };

  for (const line of periodLines) {
    const net = Number(line.debit) - Number(line.credit);
    const entry = line.journalEntry;

    let section: "OPERASI" | "INVESTASI" | "PENDANAAN" = "OPERASI";
    if (entry.sourceType === "MANUAL") {
      const counter = entry.lines.find((l) => !cashAccountIds.includes(l.accountId));
      if (counter?.account.category === "ASET") section = "INVESTASI";
      else if (counter?.account.category === "EKUITAS") section = "PENDANAAN";
    }

    const label = sectionLabel(entry.sourceType);
    const map = sectionTotals[section];
    map.set(label, round2((map.get(label) ?? 0) + net));
  }

  const toRincian = (map: Map<string, number>) =>
    Array.from(map.entries()).map(([label, amount]) => ({ label, amount: amount.toString() }));
  const totalFor = (map: Map<string, number>) => round2(Array.from(map.values()).reduce((sum, v) => sum + v, 0));

  const totalOperasi = totalFor(sectionTotals.OPERASI);
  const totalInvestasi = totalFor(sectionTotals.INVESTASI);
  const totalPendanaan = totalFor(sectionTotals.PENDANAAN);
  const kenaikanPenurunanKasBersih = round2(totalOperasi + totalInvestasi + totalPendanaan);
  const saldoKasAkhir = round2(saldoKasAwal + kenaikanPenurunanKasBersih);

  return {
    periode,
    saldoKasAwal: saldoKasAwal.toString(),
    aktivitasOperasi: { rincian: toRincian(sectionTotals.OPERASI), total: totalOperasi.toString() },
    aktivitasInvestasi: { rincian: toRincian(sectionTotals.INVESTASI), total: totalInvestasi.toString() },
    aktivitasPendanaan: { rincian: toRincian(sectionTotals.PENDANAAN), total: totalPendanaan.toString() },
    kenaikanPenurunanKasBersih: kenaikanPenurunanKasBersih.toString(),
    saldoKasAkhir: saldoKasAkhir.toString(),
    saldoKasAkhirAktual: saldoKasAkhirAktual.toString(),
    balanced: Math.abs(saldoKasAkhir - saldoKasAkhirAktual) < 0.01
  };
}

/**
 * Laporan Perhitungan Hasil Usaha — Design Spec §6.2. PENDAPATAN - BEBAN for the
 * given period (entryDate range, not cumulative like Neraca). Deliberately
 * read-only: no closing JournalEntry is auto-posted here (that needs its own
 * idempotency design — re-generating the report must not double-post), and
 * getNeraca already accounts for unclosed income via its computed "SHU Tahun
 * Berjalan (Belum Ditutup)" line. Member/non-member split is structurally
 * present but "bukan anggota" stays zero — SISKOP's tenant model is closed-loop.
 */
export async function getLaporanHasilUsaha(tenantId: string, from: Date, to: Date, unitId?: string) {
  const accounts = await db.account.findMany({
    where: { tenantId, category: { in: ["PENDAPATAN", "BEBAN"] } },
    orderBy: { code: "asc" }
  });
  const ownSums = await getAccountSumsInPeriod(tenantId, accounts.map((a) => a.id), from, to, unitId);

  const zero: AccountSums = { debit: D(0), credit: D(0) };
  const rolled = rollUpSums(accounts, ownSums);
  const levels = accountLevels(accounts);

  const contribution = (a: (typeof accounts)[number], sums: AccountSums) =>
    reportContribution(a.category, a.normalBalance, normalBalanceAmount(a.normalBalance, sums));

  const buildSection = (category: "PENDAPATAN" | "BEBAN") => {
    const inCategory = accounts.filter((a) => a.category === category);
    const items = orderDepthFirst(inCategory).map((a) => {
      // A header displays its descendants rolled up but never adds into the section total.
      const total = money(contribution(a, a.isHeader ? (rolled.get(a.id) ?? zero) : (ownSums.get(a.id) ?? zero)));
      return {
        accountId: a.id,
        code: a.code,
        name: a.name,
        anggota: total,
        bukanAnggota: "0",
        total,
        level: levels.get(a.id) ?? 1,
        parentId: a.parentId,
        isHeader: a.isHeader,
        isContra: isContraAccount(a.category, a.normalBalance)
      };
    });
    const total = inCategory.reduce((sum, a) => sum.plus(contribution(a, ownSums.get(a.id) ?? zero)), D(0));
    return { items, total };
  };

  const pendapatan = buildSection("PENDAPATAN");
  const beban = buildSection("BEBAN");
  const shuBerjalan = pendapatan.total.minus(beban.total);

  return {
    periode: { from: periodDate(from), to: periodDate(to) },
    pendapatan: { items: pendapatan.items, total: money(pendapatan.total) },
    beban: { items: beban.items, total: money(beban.total) },
    shuBerjalan: money(shuBerjalan)
  };
}

/**
 * Daftar Pembagian SHU per Anggota — Design Spec §6.4. Allocates the period's
 * SHU (from getLaporanHasilUsaha) across ShuDistributionConfig's four buckets,
 * then divides jasaSimpanan/jasaPinjaman proportionally per active member.
 * Interest-paid is re-derived via splitLoanPayment over each
 * LoanPayment in the period (same split used at posting time in lib/journal.ts)
 * rather than read off JournalLine, since PAYMENT_INTEREST/PAYMENT_PENALTY both
 * post to PENDAPATAN-category accounts and JournalLine doesn't retain which
 * transactionKind produced a given line.
 */
export async function getShuDistribution(tenantId: string, from: Date, to: Date) {
  const periode = { from: periodDate(from), to: periodDate(to) };
  const config = await db.shuDistributionConfig.findUnique({ where: { tenantId } });
  if (!config) {
    return {
      periode,
      shuBerjalan: "0",
      alokasi: null,
      anggota: [],
      catatan: "Konfigurasi alokasi SHU belum diatur (lihat Konfigurasi > Konfigurasi SHU)"
    };
  }

  const { shuBerjalan } = await getLaporanHasilUsaha(tenantId, from, to);
  const shu = D(shuBerjalan);
  const zero = D(0);
  const round = (amount: Prisma.Decimal) => amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_CEIL);

  const jasaSimpananTotal = round(shu.mul(config.jasaSimpananPercent).div(100));
  const jasaPinjamanTotal = round(shu.mul(config.jasaPinjamanPercent).div(100));
  const cadanganTotal = round(shu.mul(config.cadanganPercent).div(100));
  const lainnyaTotal = round(shu.mul(config.lainnyaPercent).div(100));

  const alokasi = {
    jasaSimpanan: { percent: Number(config.jasaSimpananPercent), total: jasaSimpananTotal.toString() },
    jasaPinjaman: { percent: Number(config.jasaPinjamanPercent), total: jasaPinjamanTotal.toString() },
    cadangan: { percent: Number(config.cadanganPercent), total: cadanganTotal.toString() },
    lainnya: { percent: Number(config.lainnyaPercent), total: lainnyaTotal.toString() }
  };

  if (shu.lte(0)) {
    return {
      periode,
      shuBerjalan,
      alokasi,
      anggota: [],
      catatan: "Tidak ada SHU positif untuk didistribusikan pada periode ini"
    };
  }

  const members = await db.member.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, memberId: true, fullName: true },
    orderBy: [{ fullName: "asc" }, { id: "asc" }]
  });

  const payments = await db.loanPayment.findMany({
    where: { tenantId, paidAt: { gte: from, lte: to } },
    select: { amount: true, loan: { select: { memberId: true, principalAmount: true, totalAmount: true } } }
  });

  const interestByMember = new Map<string, Prisma.Decimal>();
  for (const p of payments) {
    const { interest } = splitLoanPayment(p.amount, p.loan.principalAmount, p.loan.totalAmount);
    interestByMember.set(p.loan.memberId, (interestByMember.get(p.loan.memberId) ?? zero).plus(interest));
  }

  const [savings, futureTxns] = await Promise.all([
    db.saving.findMany({
      where: { tenantId, member: { isActive: true } },
      select: { id: true, memberId: true, balance: true, savingConfig: { select: { type: true } } }
    }),
    db.savingTransaction.findMany({
      where: { tenantId, createdAt: { gt: from }, saving: { tenantId, member: { isActive: true } } },
      select: { savingId: true, type: true, amount: true, createdAt: true }
    })
  ]);
  const adjustments = new Map<string, { from: Prisma.Decimal; to: Prisma.Decimal }>();
  for (const transaction of futureTxns) {
    const delta = transaction.type === "WITHDRAWAL" ? transaction.amount : transaction.amount.neg();
    const totals = adjustments.get(transaction.savingId) ?? { from: zero, to: zero };
    totals.from = totals.from.plus(delta);
    if (transaction.createdAt > to) totals.to = totals.to.plus(delta);
    adjustments.set(transaction.savingId, totals);
  }
  const emptyBalances = { fromTotal: zero, toTotal: zero, fromSukarela: zero, toSukarela: zero };
  const balances = new Map<string, typeof emptyBalances>();
  for (const saving of savings) {
    const totals = balances.get(saving.memberId) ?? { ...emptyBalances };
    const adjustment = adjustments.get(saving.id);
    const fromBalance = saving.balance.plus(adjustment?.from ?? zero);
    const toBalance = saving.balance.plus(adjustment?.to ?? zero);
    totals.fromTotal = totals.fromTotal.plus(fromBalance);
    totals.toTotal = totals.toTotal.plus(toBalance);
    if (saving.savingConfig.type === "SUKARELA") {
      totals.fromSukarela = totals.fromSukarela.plus(fromBalance);
      totals.toSukarela = totals.toSukarela.plus(toBalance);
    }
    balances.set(saving.memberId, totals);
  }
  const memberStats = members.map((m) => {
    const b = balances.get(m.id) ?? emptyBalances;
    return {
      memberId: m.id,
      memberCode: m.memberId,
      fullName: m.fullName,
      avgSavingsBalance: round(b.fromTotal.plus(b.toTotal).div(2)),
      avgSukarelaBalance: round(b.fromSukarela.plus(b.toSukarela).div(2)),
      interestPaid: interestByMember.get(m.id) ?? zero
    };
  });

  const totalAvgSavings = memberStats.reduce((sum, m) => sum.plus(m.avgSavingsBalance), zero);
  const totalInterestPaid = memberStats.reduce((sum, m) => sum.plus(m.interestPaid), zero);

  const anggota = memberStats.map((m, index) => {
    const jasaSimpanan = totalAvgSavings.gt(0) ? round(m.avgSavingsBalance.mul(jasaSimpananTotal).div(totalAvgSavings)) : zero;
    const jasaPinjaman = totalInterestPaid.gt(0) ? round(m.interestPaid.mul(jasaPinjamanTotal).div(totalInterestPaid)) : zero;

    // Presentational breakdown of jasaSimpanan by the member's own Pokok/SW vs
    // Sukarela balance mix — same pool/calculation as jasaSimpanan above, not a
    // separate allocation policy. Any rounding remainder goes to Pokok/SW so
    // shuPokokWajib + shuSukarela always equals jasaSimpanan exactly.
    const shuSukarela =
      m.avgSavingsBalance.gt(0) ? round(m.avgSukarelaBalance.mul(jasaSimpanan).div(m.avgSavingsBalance)) : zero;
    const shuPokokWajib = jasaSimpanan.minus(shuSukarela);

    return {
      no: index + 1,
      memberId: m.memberId,
      memberCode: m.memberCode,
      fullName: m.fullName,
      avgSavingsBalance: m.avgSavingsBalance.toString(),
      interestPaid: m.interestPaid.toString(),
      jasaSimpanan: jasaSimpanan.toString(),
      shuPokokWajib: shuPokokWajib.toString(),
      shuSukarela: shuSukarela.toString(),
      jasaPinjaman: jasaPinjaman.toString(),
      totalShu: jasaSimpanan.plus(jasaPinjaman).toString()
    };
  });

  const totalDibagikanKeAnggota = anggota.reduce((sum, a) => sum.plus(a.totalShu), zero);

  return { periode, shuBerjalan, alokasi, anggota, totalDibagikanKeAnggota: totalDibagikanKeAnggota.toString() };
}

/**
 * CALK (Catatan Atas Laporan Keuangan) — Design Spec §6.5. Fixed narrative
 * sections (accounting policy, basis of preparation, etc.) are rich-text the
 * tenant edits once and reuses every period (persisted in `CalkNarrative`),
 * combined with numeric sections re-derived from the already-built Neraca/
 * Laporan Hasil Usaha. The per-account "mutasi" (movement) column is just the
 * Neraca balance at the period's start minus at its end, both via getNeraca().
 */
export async function getCalk(tenantId: string, from: Date, to: Date) {
  const dayBeforeFrom = new Date(from.getTime() - 1);

  const [neracaAwal, neracaAkhir, laporanHasilUsaha, narrativeRows, modalSendiri] = await Promise.all([
    getNeraca(tenantId, dayBeforeFrom),
    getNeraca(tenantId, to),
    getLaporanHasilUsaha(tenantId, from, to),
    db.calkNarrative.findMany({ where: { tenantId } }),
    getModalSendiri(tenantId, to)
  ]);

  const narasi = Object.fromEntries(
    CALK_SECTIONS.map((section) => {
      const row = narrativeRows.find((r) => r.section === section);
      return [section, { content: row?.content ?? "", updatedAt: row?.updatedAt.toISOString() ?? null }];
    })
  );

  type NeracaItem = { accountId: string | null; code: string | null; name: string; balance: string; isHeader: boolean };
  const buildMutasi = (awalItems: NeracaItem[], akhirItems: NeracaItem[]) => {
    const awalByAccount = new Map(awalItems.map((i) => [i.accountId, i]));
    return akhirItems.filter((i) => !i.isHeader).map((item) => {
      const awal = awalByAccount.get(item.accountId);
      const saldoAwal = awal ? Number(awal.balance) : 0;
      const saldoAkhir = Number(item.balance);
      return {
        accountId: item.accountId,
        code: item.code,
        name: item.name,
        saldoAwal: saldoAwal.toString(),
        saldoAkhir: saldoAkhir.toString(),
        mutasi: round2(saldoAkhir - saldoAwal).toString()
      };
    });
  };

  return {
    periode: { from: periodDate(from), to: periodDate(to) },
    narasi,
    rincianAset: buildMutasi(neracaAwal.aset.items, neracaAkhir.aset.items),
    rincianKewajiban: buildMutasi(neracaAwal.kewajiban.items, neracaAkhir.kewajiban.items),
    rincianEkuitas: buildMutasi(neracaAwal.ekuitas.items, neracaAkhir.ekuitas.items),
    rincianPendapatan: laporanHasilUsaha.pendapatan.items.filter((i) => !i.isHeader),
    rincianBeban: laporanHasilUsaha.beban.items.filter((i) => !i.isHeader),
    shuBerjalan: laporanHasilUsaha.shuBerjalan,
    // Permenkop UKM 8/2023 Modal Sendiri at the period end, and whether it
    // reaches the Permenkop UKM 2/2024 Pasal 12 audit threshold.
    permodalan: {
      modalSendiri: modalSendiri.total.toString(),
      penyesuaianSaldoAwal: modalSendiri.adjustment.toString(),
      komposisi: komposisiModalSendiri(modalSendiri),
      ambangAudit: MODAL_DISETOR_AUDIT_THRESHOLD_RP.toString(),
      wajibAudit: modalSendiri.total.gte(MODAL_DISETOR_AUDIT_THRESHOLD_RP)
    }
  };
}

export async function upsertCalkNarrative(tenantId: string, section: CalkSection, content: string) {
  return db.calkNarrative.upsert({
    where: { tenantId_section: { tenantId, section } },
    create: { tenantId, section, content },
    update: { content }
  });
}

export function assertValidPeriod(from: Date, to: Date): void {
  if (from.getTime() > to.getTime()) {
    throw validationError("Tanggal awal periode tidak boleh setelah tanggal akhir");
  }
}
