import type { DashboardRange, PlatformDashboard } from "@siskop/types";

function makeBuckets(range: DashboardRange): string[] {
  if (range === "12m") {
    return [
      "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
      "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"
    ];
  }
  const count = range === "30d" ? 15 : 18;
  const stepDays = range === "30d" ? 2 : 5;
  const base = new Date("2026-12-05T00:00:00Z");
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(base.getTime() - i * stepDays * 86_400_000);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** Dev-only realistic Indonesian SaaS dataset for previewing all 5 CEO/Growth layers at /platform?demo=1. */
export function buildPlatformDemoDashboard(range: DashboardRange): PlatformDashboard {
  const buckets = makeBuckets(range);
  const scale = range === "12m" ? 4 : range === "90d" ? 2 : 1;

  let runningMembers = 14820;
  const growth = buckets.map((bucket, idx) => ({
    bucket,
    tenants: Math.max(1, Math.round((2 + (idx % 4) + (idx > buckets.length / 2 ? 1 : 0)) * (range === "12m" ? 2.5 : 1))),
    users: Math.round((7 + (idx % 5) * 2) * scale)
  }));

  const memberSeries = buckets.map((bucket, idx) => {
    const newMembers = Math.round((140 + idx * 18 + (idx % 3) * 35) * scale);
    runningMembers += newMembers;
    return { bucket, newMembers, totalMembers: runningMembers };
  });

  const activity = buckets.map((bucket, idx) => ({
    bucket,
    actions: Math.round((1850 + idx * 120 + (idx % 4) * 210) * scale)
  }));

  const technical = buckets.map((bucket, idx) => ({
    bucket,
    requests: Math.round((24500 + idx * 1400 + (idx % 3) * 2200) * scale),
    errorRate: idx === buckets.length - 3 ? 0.014 : 0.002 + (idx % 3) * 0.001,
    p50Ms: 42 + (idx % 5) * 4,
    p95Ms: 148 + (idx % 4) * 18
  }));

  return {
    range,
    generatedAt: new Date().toISOString(),
    kpis: {
      tenants: 84,
      users: 462,
      members: runningMembers,
      mrr: "68500000.00"
    },
    performance: {
      activeTenants7d: 64,
      activeTenants30d: 72,
      activity,
      technical
    },
    growth,
    members: {
      series: memberSeries,
      total: runningMembers
    },
    regions: [
      { code: "32", name: "Jawa Barat", tenants: 24, users: 138, members: 5420 },
      { code: "35", name: "Jawa Timur", tenants: 18, users: 102, members: 4180 },
      { code: "31", name: "DKI Jakarta", tenants: 14, users: 84, members: 3290 },
      { code: "33", name: "Jawa Tengah", tenants: 11, users: 58, members: 2610 },
      { code: "36", name: "Banten", tenants: 6, users: 31, members: 1440 },
      { code: "51", name: "Bali", tenants: 4, users: 19, members: 890 },
      { code: "12", name: "Sumatera Utara", tenants: 3, users: 15, members: 640 },
      { code: "73", name: "Sulawesi Selatan", tenants: 2, users: 9, members: 410 },
      { code: null, name: "Belum diisi", tenants: 2, users: 6, members: 230 }
    ],
    attention: [
      {
        id: "demo-1",
        severity: "critical",
        kind: "INVOICE_OVERDUE",
        message: "3 faktur langganan melewati jatuh tempo (total Rp 4.500.000)",
        href: "/platform/invoices"
      },
      {
        id: "demo-2",
        severity: "warning",
        kind: "PARTNER_APPLICATIONS",
        message: "4 pendaftaran mitra referral baru menunggu persetujuan",
        href: "/platform/partners"
      },
      {
        id: "demo-3",
        severity: "warning",
        kind: "TENANT_INACTIVE",
        message: "5 koperasi berbayar belum mencatat transaksi dalam 14 hari terakhir",
        href: "/platform/tenants"
      },
      {
        id: "demo-4",
        severity: "info",
        kind: "TENANT_NO_REGION",
        message: "2 koperasi belum melengkapi data provinsi",
        href: "/platform/tenants"
      }
    ],
    revenue: {
      mrr: "68500000.00",
      thisMonth: "74200000.00",
      previousMonth: "65800000.00",
      deltaPct: 12.8,
      series: [
        { month: "2026-01", amount: "28500000.00" },
        { month: "2026-02", amount: "32000000.00" },
        { month: "2026-03", amount: "36400000.00" },
        { month: "2026-04", amount: "39800000.00" },
        { month: "2026-05", amount: "43500000.00" },
        { month: "2026-06", amount: "47900000.00" },
        { month: "2026-07", amount: "51200000.00" },
        { month: "2026-08", amount: "55800000.00" },
        { month: "2026-09", amount: "59400000.00" },
        { month: "2026-10", amount: "62100000.00" },
        { month: "2026-11", amount: "65800000.00" },
        { month: "2026-12", amount: "74200000.00" }
      ]
    },
    referrals: {
      activePartners: 14,
      pendingApplications: 4,
      referredTenants: 29,
      referredRevenueThisMonth: "24800000.00",
      referredRevenueTotal: "186400000.00",
      commissionThisMonth: "2480000.00",
      commissionOutstanding: "6150000.00"
    }
  };
}
