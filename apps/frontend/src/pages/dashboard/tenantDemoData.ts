import type {
  CapitalDashboard,
  DashboardFinances,
  DashboardSummary,
  GrowthPoint,
  LoanQualityDashboard,
  PasarDashboard
} from "@siskop/types";

export interface TenantDemoBundle {
  summary: DashboardSummary;
  finances: DashboardFinances;
  quality: LoanQualityDashboard;
  capital: CapitalDashboard;
  pasar: PasarDashboard;
  growth: GrowthPoint[];
  pendingRegistrations: number;
}

/** Dev-only realistic Indonesian cooperative dataset for /dev/tenant-demo and /dashboard?demo=1. */
export function buildTenantDemoBundle(): TenantDemoBundle {
  const months = [
    "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
    "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"
  ];

  const growth: GrowthPoint[] = months.map((month, idx) => ({
    month,
    newMembers: 8 + (idx % 5) * 3,
    savingsNetFlow: String((38_000_000 + idx * 4_200_000 + (idx % 3) * 6_500_000).toFixed(2)),
    disbursement: String((62_000_000 + idx * 5_500_000 + (idx % 4) * 9_000_000).toFixed(2)),
    repayment: String((54_000_000 + idx * 4_800_000 + (idx % 3) * 5_000_000).toFixed(2))
  }));

  const capitalTrend = months.map((month, idx) => ({
    month,
    value: String((360_000_000 + idx * 14_500_000).toFixed(2))
  }));

  return {
    summary: {
      totalSavings: "1420500000.00",
      savingsEquity: "519500000.00",
      savingsLiability: "901000000.00",
      totalActiveLoans: "1085400000.00",
      memberCount: 348,
      memberActivity: { current: 264, previous: 249 },
      monthlyPayments: "118600000.00",
      overdueCount: 3,
      previous: {
        memberCount: 336,
        monthlyPayments: "109200000.00"
      }
    },
    finances: {
      cashBalance: "412800000.00",
      yearToDateSurplus: "184500000.00",
      yearToDateIncome: "396200000.00",
      yearToDateExpenses: "211700000.00",
      riskReserve: "64000000.00"
    },
    quality: {
      totalOutstanding: "1085400000.00",
      byKol: [
        { category: "LANCAR", count: 142, outstanding: "914200000.00" },
        { category: "DALAM_PERHATIAN", count: 11, outstanding: "102400000.00" },
        { category: "KURANG_LANCAR", count: 4, outstanding: "32800000.00" },
        { category: "DIRAGUKAN", count: 2, outstanding: "14500000.00" },
        { category: "MACET", count: 3, outstanding: "21500000.00" }
      ],
      nplRatio: "6.34",
      ldr: "76.4",
      topOverdue: [
        { loanId: "demo-l1", memberName: "Hendra Wijaya", kolCategory: "MACET", outstanding: "11200000.00" },
        { loanId: "demo-l2", memberName: "Siti Aminah", kolCategory: "MACET", outstanding: "6800000.00" },
        { loanId: "demo-l3", memberName: "Budi Santoso", kolCategory: "DIRAGUKAN", outstanding: "9400000.00" },
        { loanId: "demo-l4", memberName: "Rina Kartika", kolCategory: "KURANG_LANCAR", outstanding: "12500000.00" }
      ]
    },
    capital: {
      modalSendiri: "519500000.00",
      komposisi: [
        { equityClass: "SIMPANAN_POKOK", amount: "174000000.00" },
        { equityClass: "SIMPANAN_WAJIB", amount: "261500000.00" },
        { equityClass: "CADANGAN_UMUM", amount: "84000000.00" }
      ],
      penyesuaianSaldoAwal: "0.00",
      trend: capitalTrend,
      totalAset: "1945000000.00",
      rasioModalSendiriAset: "26.7",
      audit: {
        threshold: "5000000000.00",
        progressPct: "38.9",
        reached: false,
        applies: true
      },
      klasifikasi: "KSP_II",
      bmpp: {
        topBorrowers: [
          {
            memberId: "m1",
            memberName: "CV Maju Bersama (Hendra)",
            isRelatedParty: false,
            principal: "68000000.00",
            limitPct: 15,
            limit: "77925000.00",
            usagePct: "87.3"
          },
          {
            memberId: "m2",
            memberName: "Dewi Lestari (Pengurus)",
            isRelatedParty: true,
            principal: "36000000.00",
            limitPct: 10,
            limit: "51950000.00",
            usagePct: "69.3"
          }
        ]
      },
      konsentrasiSimpanan: []
    },
    pasar: {
      setoranHariIni: "8450000.00",
      batchBelumDiverifikasi: 2,
      totalTunggakan: "14200000.00"
    },
    growth,
    pendingRegistrations: 4
  };
}
