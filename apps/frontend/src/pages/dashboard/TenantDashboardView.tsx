import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  ShieldCheck
} from "lucide-react";
import {
  type CapitalDashboard,
  type DashboardFinances,
  type DashboardSummary,
  type GrowthPoint,
  type KspClass,
  type LoanQualityDashboard,
  type PasarDashboard
} from "@siskop/types";
import { formatAngkaRingkas, formatRupiah } from "@/lib/format";
import { type Suggestion, type SuggestionTone } from "@/lib/aiSuggestions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { KOL_ORDER, kolText } from "@/components/shared/KOLBadge";
import { type AttentionItem } from "./attention";
import { KOL_COLORS } from "./chartColors";

const KSP_LABEL: Record<KspClass, string> = {
  KSP_I: "KSP I",
  KSP_II: "KSP II",
  KSP_III: "KSP III",
  KSP_IV: "KSP IV"
};

const ATT_VARIANT = { bad: "destructive", warn: "warn", info: "outline" } as const;
const ATT_LABEL = { bad: "Kritis", warn: "Perlu dicek", info: "Info" } as const;

const SUGGESTION_ICON: Record<SuggestionTone, typeof AlertTriangle> = {
  danger: AlertTriangle,
  warning: AlertCircle,
  info: Info,
  success: CheckCircle2
};

const SUGGESTION_COLOR: Record<SuggestionTone, string> = {
  danger: "text-destructive",
  warning: "text-warning",
  info: "text-info",
  success: "text-success"
};

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
function monthLabel(ym: string): string {
  const [, m] = ym.split("-");
  return MONTHS_SHORT[Number(m) - 1] ?? ym;
}

function fmtPct(value: string | null | undefined): string {
  if (value === null || value === undefined) return "-";
  return `${Number(value).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;
}

type CashTab = "loans" | "savings" | "members" | "capital";
type WindowMonths = 3 | 6 | 12;

export interface TenantDashboardViewProps {
  header: React.ReactNode;
  attention: AttentionItem[];
  summary?: DashboardSummary;
  finances?: DashboardFinances;
  quality?: LoanQualityDashboard;
  capital?: CapitalDashboard;
  pasar?: PasarDashboard;
  growth: GrowthPoint[];
  suggestions: Suggestion[];
  canSeeLoans: boolean;
  unitId?: string;
}

export function TenantDashboardView({
  header,
  attention,
  summary,
  finances,
  quality,
  capital,
  pasar,
  growth,
  suggestions,
  canSeeLoans,
  unitId
}: TenantDashboardViewProps) {
  const [cashTab, setCashTab] = useState<CashTab>("loans");
  const [months, setMonths] = useState<WindowMonths>(6);
  const hasComplianceRisk = Boolean(
    (capital?.rasioModalSendiriAset !== null &&
      capital?.rasioModalSendiriAset !== undefined &&
      Number(capital.rasioModalSendiriAset) < 10) ||
      (capital?.audit.applies && capital.audit.reached) ||
      (capital?.konsentrasiSimpanan.length ?? 0) > 0 ||
      (capital?.bmpp.topBorrowers.some((b) => b.usagePct !== null && Number(b.usagePct) >= 80) ?? false)
  );
  const [showCompliance, setShowCompliance] = useState<boolean | null>(null);
  const complianceOpen = showCompliance ?? hasComplianceRisk;
  const gradId = useId();

  const nplNum = quality?.nplRatio !== null && quality?.nplRatio !== undefined ? Number(quality.nplRatio) : null;
  const memberDelta = summary ? summary.memberCount - summary.previous.memberCount : 0;

  // Prepare windowed chart series
  const slicedGrowth = growth.slice(-months);
  const slicedCapital = (capital?.trend ?? []).slice(-months);

  const loanChartData = slicedGrowth.map((g) => ({
    label: monthLabel(g.month),
    pencairan: Number(g.disbursement),
    angsuran: Number(g.repayment)
  }));

  const singleChartData =
    cashTab === "savings"
      ? slicedGrowth.map((g) => ({ label: monthLabel(g.month), value: Number(g.savingsNetFlow) }))
      : cashTab === "members"
        ? slicedGrowth.map((g) => ({ label: monthLabel(g.month), value: g.newMembers }))
        : slicedCapital.map((c) => ({ label: monthLabel(c.month), value: Number(c.value) }));

  // KOL summary rows
  const totalOutstanding = Number(quality?.totalOutstanding ?? 0);
  const kolRows = KOL_ORDER.map((cat) => {
    const match = quality?.byKol.find((k) => k.category === cat);
    const out = Number(match?.outstanding ?? 0);
    const pct = totalOutstanding > 0 ? Math.round((out / totalOutstanding) * 100) : 0;
    return { category: cat, count: match?.count ?? 0, outstanding: out, pct };
  });

  const ldrNum = quality?.ldr !== null && quality?.ldr !== undefined ? Number(quality.ldr) : null;

  const kpiCards = [
    {
      label: "Likuiditas (LDR & Kas)",
      value: quality?.ldr !== null && quality?.ldr !== undefined ? `LDR ${fmtPct(quality.ldr)}` : formatRupiah(Number(finances?.cashBalance ?? 0)),
      sub: `Kas ${finances?.cashBalance !== null && finances?.cashBalance !== undefined ? formatRupiah(Number(finances.cashBalance)) : "-"} · Cadangan ${formatRupiah(Number(finances?.riskReserve ?? 0))}`,
      tone: ldrNum === null ? ("neutral" as const) : ldrNum > 90 ? ("bad" as const) : ("good" as const)
    },
    {
      label: "Pinjaman Aktif & NPL",
      value: formatRupiah(Number(summary?.totalActiveLoans ?? 0)),
      sub: `NPL ${fmtPct(quality?.nplRatio)} · KOL 5 Macet: ${(summary?.overdueCount ?? 0).toLocaleString("id-ID")}`,
      tone: nplNum === null ? ("neutral" as const) : nplNum >= 5 ? ("bad" as const) : ("good" as const)
    },
    {
      label: "Total Simpanan",
      value: formatRupiah(Number(summary?.totalSavings ?? 0)),
      sub: `Modal ${formatRupiah(Number(summary?.savingsEquity ?? 0))} · Tarik ${formatRupiah(Number(summary?.savingsLiability ?? 0))}`,
      tone: "neutral" as const
    },
    {
      label: "SHU Berjalan & Anggota",
      value: formatRupiah(Number(finances?.yearToDateSurplus ?? 0)),
      sub: `${(summary?.memberCount ?? 0).toLocaleString("id-ID")} anggota (${memberDelta >= 0 ? "+" : ""}${memberDelta} bln ini)`,
      tone: Number(finances?.yearToDateSurplus ?? 0) >= 0 ? ("good" as const) : ("bad" as const)
    }
  ];

  return (
    <div className="space-y-5">
      {header}

      {/* 1. North-Star Cooperative KPIs (LDR, NPL/KOL 5, Simpanan, SHU) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {kpiCards.map((card) => (
          <Card key={card.label}>
            <CardContent className="p-4">
              <p className="text-xs font-semibold text-muted-foreground">{card.label}</p>
              <p className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums text-foreground">
                {card.value}
              </p>
              <p
                className={
                  card.tone === "good"
                    ? "mt-1 truncate text-xs font-medium text-success tabular-nums"
                    : card.tone === "bad"
                      ? "mt-1 truncate text-xs font-medium text-destructive tabular-nums"
                      : "mt-1 truncate text-xs text-muted-foreground tabular-nums"
                }
              >
                {card.sub}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* 2. Immediate Focus: KOL 1-5 & LDR + Cash Flow & Growth */}
      <section aria-label="Kualitas pinjaman dan arus kas" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
        {/* Left: Unified KOL 1-5 Risk Table + LDR & Top Overdue */}
        {canSeeLoans ? (
          <Card className="flex flex-col">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">Kualitas Pinjaman (KOL 1–5)</CardTitle>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline">LDR {fmtPct(quality?.ldr)}</Badge>
                  <Badge variant={nplNum !== null && nplNum >= 5 ? "destructive" : "secondary"}>
                    NPL {fmtPct(quality?.nplRatio)}
                  </Badge>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Total baki debet {formatRupiah(totalOutstanding)}
              </p>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col gap-3">
              {/* Segmented KOL bar */}
              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                {kolRows.map((row) =>
                  row.pct > 0 ? (
                    <div
                      key={row.category}
                      style={{ width: `${row.pct}%`, backgroundColor: KOL_COLORS[row.category] }}
                    />
                  ) : null
                )}
              </div>

              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="h-7 text-xs">Status</TableHead>
                    <TableHead className="h-7 text-right text-xs">Rek</TableHead>
                    <TableHead className="h-7 text-right text-xs">Baki Debet</TableHead>
                    <TableHead className="h-7 text-right text-xs">Porsi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {kolRows.map((row) => {
                    const isMacet = row.category === "MACET";
                    return (
                      <TableRow key={row.category} className={cn("relative h-11", canSeeLoans && "cursor-pointer focus-within:bg-muted/50", isMacet && row.count > 0 && "bg-destructive/5")}>
                        <TableCell className="py-1.5 text-xs font-medium">
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: KOL_COLORS[row.category] }}
                              aria-hidden="true"
                            />
                            <span className={isMacet && row.count > 0 ? "font-bold text-destructive" : undefined}>
                              {canSeeLoans ? <Link
                                to={`/loans?kolCategory=${row.category}&status=ACTIVE${unitId ? `&unitId=${encodeURIComponent(unitId)}` : ""}`}
                                className="after:absolute after:inset-0 focus-visible:outline-none after:focus-visible:ring-2 after:focus-visible:ring-ring"
                              >{kolText(row.category)}</Link> : kolText(row.category)}
                            </span>
                          </span>
                        </TableCell>
                        <TableCell className="py-1.5 text-right text-xs tabular-nums">{row.count}</TableCell>
                        <TableCell className="py-1.5 text-right text-xs font-semibold tabular-nums">
                          {formatRupiah(row.outstanding)}
                        </TableCell>
                        <TableCell className="py-1.5 text-right text-xs tabular-nums text-muted-foreground">
                          {row.pct}%
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>

              {quality && quality.topOverdue.length > 0 ? (
                <div className="border-t border-border pt-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="font-semibold text-muted-foreground">Penunggak terbesar</span>
                    <Link to="/loans/overdue" className="font-semibold text-primary hover:underline">
                      Semua tunggakan →
                    </Link>
                  </div>
                  <ul className="space-y-1 text-xs">
                    {quality.topOverdue.slice(0, 3).map((item) => (
                      <li key={item.loanId} className="flex items-center justify-between gap-2">
                        <span className="truncate text-foreground">{item.memberName}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-destructive">
                          {formatRupiah(Number(item.outstanding))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardContent>
          </Card>
        ) : null}

        {/* Right: Tabbed Cash Flow & Growth Chart */}
        <Card className="flex flex-col">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">Arus Kas &amp; Pertumbuhan</CardTitle>
                <p className="text-xs text-muted-foreground">
                  Pantau pencairan, angsuran, arus simpanan, anggota, dan modal sendiri
                </p>
              </div>
              <div className="flex gap-1" role="group" aria-label="Rentang bulan">
                {([3, 6, 12] as const).map((m) => (
                  <Button
                    key={m}
                    type="button"
                    size="sm"
                    variant={months === m ? "default" : "outline"}
                    onClick={() => setMonths(m)}
                  >
                    {m} bln
                  </Button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-1 pt-2" role="tablist" aria-label="Grafik koperasi">
              {(
                [
                  ["loans", "Pencairan vs Angsuran"],
                  ["savings", "Arus Simpanan"],
                  ["members", "Anggota Baru"],
                  ["capital", "Modal Sendiri"]
                ] as const
              ).map(([key, label]) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  role="tab"
                  aria-selected={cashTab === key}
                  variant={cashTab === key ? "default" : "outline"}
                  onClick={() => setCashTab(key)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="flex-1">
            {cashTab === "loans" ? (
              <div className="h-[250px]" role="img" aria-label="Grafik pencairan dan angsuran">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={loanChartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} width={52} tickFormatter={(v: number) => formatAngkaRingkas(v)} />
                    <Tooltip
                      formatter={(v, name) => [formatRupiah(Number(v)), String(name)]}
                      contentStyle={{
                        borderRadius: "10px",
                        borderColor: "hsl(var(--border))",
                        backgroundColor: "hsl(var(--popover))",
                        color: "hsl(var(--popover-foreground))",
                        fontSize: "12px"
                      }}
                    />
                    <Bar dataKey="pencairan" name="Pencairan" fill="hsl(var(--chart-3))" radius={[4, 4, 0, 0]} maxBarSize={26} />
                    <Bar dataKey="angsuran" name="Angsuran" fill="hsl(var(--chart-2))" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-[250px]" role="img" aria-label="Grafik pertumbuhan koperasi">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={singleChartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                    <defs>
                      <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="hsl(var(--chart-3))" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="hsl(var(--chart-3))" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis
                      tick={{ fontSize: 11 }}
                      width={52}
                      allowDecimals={false}
                      tickFormatter={(v: number) => (cashTab === "members" ? String(v) : formatAngkaRingkas(v))}
                    />
                    <Tooltip
                      formatter={(v) => [
                        cashTab === "members" ? `${Number(v).toLocaleString("id-ID")} anggota` : formatRupiah(Number(v)),
                        cashTab === "savings" ? "Arus bersih" : cashTab === "members" ? "Anggota baru" : "Modal sendiri"
                      ]}
                      contentStyle={{
                        borderRadius: "10px",
                        borderColor: "hsl(var(--border))",
                        backgroundColor: "hsl(var(--popover))",
                        color: "hsl(var(--popover-foreground))",
                        fontSize: "12px"
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="value"
                      stroke="hsl(var(--chart-3))"
                      strokeWidth={2}
                      fill={`url(#${gradId})`}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      {/* 3. Financial Summary + Unified Actions & Strategic Recommendations (Bottom) */}
      <section aria-label="Ringkasan keuangan dan rekomendasi tindak lanjut" className="grid gap-4 lg:grid-cols-2">
        {/* Left: Compact Financial & Unit Snapshot Table */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Ringkasan Keuangan &amp; Operasional</CardTitle>
            <p className="text-xs text-muted-foreground">Akumulasi tahun berjalan (YTD) dan kas harian</p>
          </CardHeader>
          <CardContent>
            <dl className="divide-y divide-border text-sm">
              {[
                { label: "Pendapatan (YTD)", value: formatRupiah(Number(finances?.yearToDateIncome ?? 0)) },
                { label: "Beban operasional (YTD)", value: formatRupiah(Number(finances?.yearToDateExpenses ?? 0)) },
                { label: "SHU berjalan (YTD)", value: formatRupiah(Number(finances?.yearToDateSurplus ?? 0)), strong: true },
                { label: "Angsuran masuk bulan ini", value: formatRupiah(Number(summary?.monthlyPayments ?? 0)) },
                { label: "Cadangan risiko", value: formatRupiah(Number(finances?.riskReserve ?? 0)) },
                ...(pasar
                  ? [
                      { label: "Setoran unit pasar hari ini", value: formatRupiah(Number(pasar.setoranHariIni)) },
                      { label: "Tunggakan pasar & angsuran", value: formatRupiah(Number(pasar.totalTunggakan)) }
                    ]
                  : [])
              ].map((row) => (
                <div key={row.label} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
                  <dt className="text-muted-foreground">{row.label}</dt>
                  <dd className={row.strong ? "font-extrabold tabular-nums text-foreground" : "font-semibold tabular-nums text-foreground"}>
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>

        {/* Right: Merged Tindakan Hari Ini + Rekomendasi Strategis */}
        <Card className="flex flex-col">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Tindakan &amp; Rekomendasi</CardTitle>
              {attention.length > 0 ? (
                <Badge variant="outline">{attention.length} perlu aksi</Badge>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              Daftar tugas mendesak dan saran strategis berdasarkan kondisi koperasi saat ini
            </p>
          </CardHeader>
          <CardContent className="flex-1 space-y-3">
            {attention.length === 0 && suggestions.length === 0 ? (
              <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
                <span>Semua indikator utama dalam kondisi sehat.</span>
              </div>
            ) : (
              <>
                {attention.length > 0 ? (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {attention.map((item) => (
                      <li key={item.id}>
                        <Link
                          to={item.to}
                          className="flex items-center justify-between gap-2.5 px-3 py-2 text-xs transition-colors hover:bg-muted/40"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <Badge variant={ATT_VARIANT[item.tone]} className="shrink-0">
                              {ATT_LABEL[item.tone]}
                            </Badge>
                            <span className="truncate font-semibold text-foreground">{item.title}</span>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary">
                            {item.actionLabel} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {suggestions.length > 0 ? (
                  <ul className="space-y-2 pt-1">
                    {suggestions.slice(0, 3).map((item) => {
                      const Icon = SUGGESTION_ICON[item.tone];
                      return (
                        <li key={item.id} className="flex items-start gap-2">
                          <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${SUGGESTION_COLOR[item.tone]}`} aria-hidden="true" />
                          <p className="text-xs leading-relaxed text-foreground">{item.text}</p>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </>
            )}
          </CardContent>
        </Card>
      </section>

      {/* 5. Kepatuhan Regulasi Kemenkop (Compact Bar + Collapsible Details) */}
      {capital ? (
        <section aria-labelledby="section-compliance" className="space-y-3">
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
                >
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <div>
                  <h2 id="section-compliance" className="text-sm font-bold text-foreground">
                    Kepatuhan Regulasi Kemenkop (Permenkop 8/2023)
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Permodalan, ambang audit eksternal, dan BMPP peminjam terbesar
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 text-xs tabular-nums">
                <div>
                  <span className="block text-muted-foreground">Klasifikasi</span>
                  <strong className="text-sm font-bold text-foreground">{KSP_LABEL[capital.klasifikasi]}</strong>
                </div>
                <div>
                  <span className="block text-muted-foreground">Modal Sendiri / Aset</span>
                  <strong
                    className={
                      capital.rasioModalSendiriAset !== null && Number(capital.rasioModalSendiriAset) < 10
                        ? "text-sm font-bold text-destructive"
                        : "text-sm font-bold text-success"
                    }
                  >
                    {fmtPct(capital.rasioModalSendiriAset)}
                  </strong>
                </div>
                <div>
                  <span className="block text-muted-foreground">Ambang Audit</span>
                  <strong className="text-sm font-bold text-foreground">{fmtPct(capital.audit.progressPct)}</strong>
                </div>
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-expanded={complianceOpen}
                onClick={() => setShowCompliance(!complianceOpen)}
              >
                {complianceOpen ? (
                  <>
                    Sembunyikan rincian <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    Lihat rincian kepatuhan <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </Button>
            </CardContent>
          </Card>

          {complianceOpen ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Peminjam Terbesar vs Batas BMPP</CardTitle>
                </CardHeader>
                <CardContent>
                  {capital.bmpp.topBorrowers.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Belum ada pinjaman aktif.</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="h-8 text-xs">Anggota</TableHead>
                          <TableHead className="h-8 text-right text-xs">Pokok</TableHead>
                          <TableHead className="h-8 text-right text-xs">Pakai BMPP</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {capital.bmpp.topBorrowers.map((b) => (
                          <TableRow key={b.memberId}>
                            <TableCell className="py-2 text-xs font-medium">{b.memberName}</TableCell>
                            <TableCell className="py-2 text-right text-xs tabular-nums">
                              {formatRupiah(Number(b.principal))}
                            </TableCell>
                            <TableCell className="py-2 text-right text-xs font-semibold tabular-nums">
                              {fmtPct(b.usagePct)} / {b.limitPct}%
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Ringkasan Modal Sendiri &amp; Aset</CardTitle>
                </CardHeader>
                <CardContent>
                  <dl className="divide-y divide-border text-sm">
                    <div className="flex justify-between py-2 first:pt-0">
                      <dt className="text-muted-foreground">Modal sendiri</dt>
                      <dd className="font-bold tabular-nums">{formatRupiah(Number(capital.modalSendiri))}</dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-muted-foreground">Total aset</dt>
                      <dd className="font-semibold tabular-nums">{formatRupiah(Number(capital.totalAset))}</dd>
                    </div>
                    <div className="flex justify-between py-2 last:pb-0">
                      <dt className="text-muted-foreground">Ambang wajib audit eksternal</dt>
                      <dd className="font-semibold tabular-nums">{formatRupiah(Number(capital.audit.threshold))}</dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
