import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine
} from "recharts";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Info,
  ShieldAlert,
  Sparkles,
  TrendingUp
} from "lucide-react";
import {
  EQUITY_CLASS_LABELS,
  type CapitalDashboard,
  type DashboardSummary,
  type GrowthPoint,
  type KspClass,
  type LoanQualityDashboard,
  type MemberRegistrationRequest,
  type PasarDashboard
} from "@siskop/types";
import { apiFetch, apiFetchPage, ApiRequestError } from "@/api/client";
import { formatAngkaRingkas, formatRupiah, formatRupiahRingkas, formatRupiahSingkat } from "@/lib/format";
import { buildAiSuggestions, type SuggestionTone } from "@/lib/aiSuggestions";
import { ALL_UNITS } from "@/lib/unit";
import { useUnitScope } from "@/stores/unit-scope";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { usePermissions } from "@/hooks/usePermissions";
import { useEntitlements, useSubscription } from "@/hooks/useEntitlements";
import { KOL_ORDER, kolText } from "@/components/shared/KOLBadge";
import { KOL_COLORS, SERIES, STATUS } from "./chartColors";
import { AttentionPanel } from "./AttentionPanel";
import { buildAttentionItems } from "./attention";
import { TrendChart } from "./TrendChart";

const GLASS =
  "rounded-2xl border border-border/70 bg-card/75 p-4 shadow-sm backdrop-blur-md dark:border-white/10 dark:bg-card/60";

const KSP_CLASS_LABEL: Record<KspClass, string> = {
  KSP_I: "KSP I",
  KSP_II: "KSP II",
  KSP_III: "KSP III",
  KSP_IV: "KSP IV"
};

const SUGGESTION_ICONS: Record<SuggestionTone, typeof AlertTriangle> = {
  danger: AlertTriangle,
  warning: AlertCircle,
  info: Info,
  success: CheckCircle2
};

const SUGGESTION_COLORS: Record<SuggestionTone, string> = {
  danger: "text-destructive",
  warning: "text-warning",
  info: "text-info",
  success: "text-success"
};

const CAPITAL_RATIO_MIN = 10;
const NPL_MAX = 5;

type SecondaryTab = "capital" | "savings" | "members";

function percent(value: string | null | undefined): string {
  return value === null || value === undefined
    ? "—"
    : `${Number(value).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;
}

function ChartTooltip({
  active,
  payload,
  label,
  format = "rupiah"
}: {
  active?: boolean;
  payload?: { name?: string; value: number; color?: string }[];
  label?: string;
  format?: "rupiah" | "count";
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-border/80 bg-popover/95 px-3 py-2 shadow-lg backdrop-blur-md">
      <p className="mb-1 text-xs font-semibold text-muted-foreground">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="text-xs font-bold tabular-nums text-foreground">
          {format === "rupiah" ? formatRupiah(p.value) : `${p.value.toLocaleString("id-ID")} anggota`}
        </p>
      ))}
    </div>
  );
}

function Meter({ pct, marker, color = SERIES.primary, label }: { pct: number; marker?: number; color?: string; label: string }) {
  return (
    <div
      className="relative h-2 w-full rounded-full bg-muted/80"
      role="meter"
      aria-label={label}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="h-2 rounded-full transition-all" style={{ width: `${Math.min(100, Math.max(0, pct))}%`, backgroundColor: color }} />
      {marker !== undefined && (
        <div className="absolute -top-0.5 h-3 w-0.5 bg-foreground/60" style={{ left: `${Math.min(100, marker)}%` }} aria-hidden="true" />
      )}
    </div>
  );
}

function SectionLabel({ title, icon: Icon }: { title: string; icon?: typeof TrendingUp }) {
  return (
    <div className="flex items-center gap-2">
      {Icon && <Icon className="h-4 w-4 text-primary" aria-hidden="true" />}
      <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{title}</h2>
    </div>
  );
}

export function DashboardPage() {
  const navigate = useNavigate();
  const unitId = useUnitScope((s) => s.unitId);
  const { can } = usePermissions();
  const { isLocked, isLoading: entitlementsLoading } = useEntitlements();
  const subscription = useSubscription();
  const [secondaryTab, setSecondaryTab] = useState<SecondaryTab>("capital");
  const unitQuery = unitId === ALL_UNITS ? "" : `?unitId=${encodeURIComponent(unitId)}`;

  const summaryQuery = useQuery({
    queryKey: ["dashboard", "summary", unitId],
    queryFn: () => apiFetch<DashboardSummary>(`/dashboard/summary${unitQuery}`)
  });
  const growthQuery = useQuery({
    queryKey: ["dashboard", "growth", unitId],
    queryFn: () => apiFetch<GrowthPoint[]>(`/dashboard/growth${unitQuery}`)
  });
  const capitalQuery = useQuery({
    queryKey: ["dashboard", "capital", unitId],
    queryFn: () => apiFetch<CapitalDashboard>(`/dashboard/capital${unitQuery}`)
  });
  const qualityQuery = useQuery({
    queryKey: ["dashboard", "loan-quality", unitId],
    queryFn: () => apiFetch<LoanQualityDashboard>(`/dashboard/loan-quality${unitQuery}`)
  });
  const pasarQuery = useQuery({
    queryKey: ["dashboard", "pasar"],
    queryFn: () => apiFetch<PasarDashboard>("/dashboard/pasar"),
    enabled: !entitlementsLoading && !isLocked("unit_pasar"),
    retry: (count, err) => (err instanceof ApiRequestError && err.code === "FEATURE_NOT_ENTITLED" ? false : count < 3)
  });
  const registrationsQuery = useQuery({
    queryKey: ["members", "registration-requests", "pending-count"],
    queryFn: () => apiFetchPage<MemberRegistrationRequest[]>("/members/registration-requests?status=PENDING&page=1&limit=1"),
    enabled: can("members", "read") && !entitlementsLoading && !isLocked("self_registration"),
    retry: false
  });

  const summary = summaryQuery.data;
  const capital = capitalQuery.data;
  const quality = qualityQuery.data;
  const pasar = pasarQuery.data;

  const growth = (growthQuery.data ?? []).map((g) => ({
    month: g.month,
    disbursement: parseFloat(g.disbursement),
    repayment: parseFloat(g.repayment),
    savingsNetFlow: parseFloat(g.savingsNetFlow),
    newMembers: g.newMembers
  }));
  const capitalTrend = (capital?.trend ?? []).map((p) => ({ month: p.month, value: parseFloat(p.value) }));

  const suggestionsLoading = summaryQuery.isPending || growthQuery.isPending;
  const suggestions = buildAiSuggestions(
    summary,
    growth.map((g) => ({ month: g.month, value: g.disbursement })),
    growth.map((g) => ({ month: g.month, value: g.repayment })),
    { capital, loanQuality: quality }
  );

  const attentionItems = buildAttentionItems({
    summary,
    quality,
    capital,
    pasar,
    subscription: subscription.data,
    pendingRegistrations: registrationsQuery.data?.meta.total,
    canSeeLoans: can("loans", "read"),
    route: (href, feature) => (feature && isLocked(feature) ? `/langganan?fitur=${feature}` : href)
  });

  const kolRows = KOL_ORDER.map(
    (category) => quality?.byKol.find((k) => k.category === category) ?? { category, count: 0, outstanding: "0" }
  );
  const totalKolCount = kolRows.reduce((s, r) => s + r.count, 0);
  const totalKolOutstanding = Number(quality?.totalOutstanding ?? 0);
  const nplNum = quality?.nplRatio ? Number(quality.nplRatio) : null;
  const capitalRatio = capital?.rasioModalSendiriAset ? Number(capital.rasioModalSendiriAset) : null;
  const bmppBorrowers = (capital?.bmpp.topBorrowers ?? []).filter((b) => b.usagePct !== null).slice(0, 4);
  const memberDiff = summary ? summary.memberCount - summary.previous.memberCount : 0;

  return (
    <div className="relative space-y-5 rounded-3xl bg-[radial-gradient(ellipse_at_top_left,hsl(var(--primary)/0.08),transparent_52%),radial-gradient(ellipse_at_bottom_right,hsl(var(--info)/0.08),transparent_52%)] p-1 sm:p-2">
      {/* Compact Executive Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight text-foreground">Ringkasan Eksekutif</h1>
          {capital && (
            <Badge variant="outline" className="bg-card/70 backdrop-blur-sm">
              {KSP_CLASS_LABEL[capital.klasifikasi]}
            </Badge>
          )}
        </div>
        {(summary?.odsVerifiedAt || summary?.jatimVerifiedAt) && (
          <Badge variant="ok">
            Terverifikasi {summary.odsVerifiedAt ? "ODS" : "Diskop Jatim"}
          </Badge>
        )}
      </div>

      {/* GRUP 1: RISIKO & PRIORITAS UTAMA */}
      <section className="space-y-2.5" aria-label="Risiko dan prioritas utama">
        <SectionLabel title="Risiko & Prioritas Utama" icon={ShieldAlert} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <AttentionPanel
              items={attentionItems}
              isLoading={summaryQuery.isPending}
              isError={summaryQuery.isError}
              onRetry={() => void summaryQuery.refetch()}
            />
          </div>

          <div className={`${GLASS} flex flex-col justify-between space-y-3 lg:col-span-7`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-foreground">Kualitas Pinjaman (KOL)</h3>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-lg border border-border/60 bg-background/60 px-2.5 py-1 font-semibold tabular-nums dark:border-white/10">
                  NPL:{" "}
                  <span style={{ color: nplNum !== null && nplNum > NPL_MAX ? STATUS.critical : STATUS.good }}>
                    {percent(quality?.nplRatio)}
                  </span>
                </span>
                <span className="rounded-lg border border-border/60 bg-background/60 px-2.5 py-1 font-semibold tabular-nums dark:border-white/10">
                  LDR: {percent(quality?.ldr)}
                </span>
                <button
                  type="button"
                  onClick={() => navigate("/loans/overdue")}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold text-primary hover:underline"
                >
                  Lihat tunggakan
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {qualityQuery.isPending ? (
              <Skeleton className="h-44 w-full rounded-xl" />
            ) : totalKolCount === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Belum ada pinjaman aktif.</p>
            ) : (
              <>
                <div role="img" aria-label="Sebaran KOL pinjaman aktif" className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
                  {kolRows
                    .filter((r) => r.count > 0)
                    .map((r) => (
                      <div
                        key={r.category}
                        style={{ flexGrow: r.count, backgroundColor: KOL_COLORS[r.category] }}
                        title={`${kolText(r.category)}: ${r.count} pinjaman`}
                      />
                    ))}
                </div>

                <Table aria-label="Tabel kualitas pinjaman menurut KOL">
                  <TableHeader>
                    <TableRow className="border-border/60">
                      <TableHead className="h-8 text-xs">Kolektibilitas</TableHead>
                      <TableHead className="h-8 text-right text-xs">Pinjaman</TableHead>
                      <TableHead className="h-8 text-right text-xs">Sisa Tagihan</TableHead>
                      <TableHead className="h-8 text-right text-xs">Porsi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {kolRows.map((r) => {
                      const share = totalKolOutstanding > 0 ? (Number(r.outstanding) / totalKolOutstanding) * 100 : 0;
                      return (
                        <TableRow key={r.category} className="relative h-11 border-border/50">
                          <TableCell className="py-1.5 text-xs font-medium">
                            <span className="inline-flex items-center gap-2">
                              <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: KOL_COLORS[r.category] }} aria-hidden="true" />
                              {can("loans", "read") ? (
                                <Link to={`/loans?kolCategory=${r.category}&status=ACTIVE`}
                                  aria-label={`Lihat anggota ${kolText(r.category)}`}
                                  className="after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
                                  {kolText(r.category)}
                                </Link>
                              ) : kolText(r.category)}
                            </span>
                          </TableCell>
                          <TableCell className="py-1.5 text-right text-xs tabular-nums">{r.count}</TableCell>
                          <TableCell className="py-1.5 text-right text-xs font-semibold tabular-nums">
                            {formatRupiahRingkas(r.outstanding)}
                          </TableCell>
                          <TableCell className="py-1.5 text-right text-xs tabular-nums text-muted-foreground">
                            {share.toFixed(1)}%
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>

                {quality && quality.topOverdue.length > 0 && (
                  <div className="border-t border-border/60 pt-2">
                    <p className="mb-1 text-xs font-semibold text-muted-foreground">Tunggakan Terbesar</p>
                    <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                      {quality.topOverdue.slice(0, 4).map((l) => (
                        <button
                          key={l.loanId}
                          type="button"
                          onClick={() => navigate(`/loans/${l.loanId}`)}
                          className="flex items-center justify-between gap-2 rounded-lg bg-background/50 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted dark:bg-white/[0.03]"
                        >
                          <span className="truncate font-medium text-foreground">{l.memberName}</span>
                          <span className="shrink-0 font-bold tabular-nums text-destructive">
                            {formatRupiahSingkat(Number(l.outstanding))}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </section>

      {/* GRUP 2: POSISI KEUANGAN & PERMODALAN (TABEL KOMPAK) */}
      <section className="space-y-2.5" aria-label="Posisi keuangan dan permodalan">
        <SectionLabel title="Posisi Keuangan & Permodalan" icon={TrendingUp} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Compact Executive Summary Table (replaces 4 small cards) */}
          <div className={`${GLASS} lg:col-span-7`}>
            <h3 className="mb-2 text-sm font-bold text-foreground">Ringkasan Posisi Koperasi</h3>
            {summaryQuery.isPending ? (
              <Skeleton className="h-44 w-full rounded-xl" />
            ) : (
              <Table aria-label="Ringkasan posisi koperasi">
                <TableHeader>
                  <TableRow className="border-border/60">
                    <TableHead className="h-8 text-xs">Indikator</TableHead>
                    <TableHead className="h-8 text-right text-xs">Nilai Saat Ini</TableHead>
                    <TableHead className="h-8 text-right text-xs">Rincian</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow className="cursor-pointer border-border/50 hover:bg-muted/50" onClick={() => navigate("/savings")}>
                    <TableCell className="py-2.5 text-xs font-semibold">Total Simpanan</TableCell>
                    <TableCell className="py-2.5 text-right text-sm font-bold tabular-nums">
                      {summary ? formatRupiah(summary.totalSavings) : "—"}
                    </TableCell>
                    <TableCell className="py-2.5 text-right text-xs text-muted-foreground">
                      {summary
                        ? `Modal ${formatRupiahRingkas(summary.savingsEquity)} · Sukarela ${formatRupiahRingkas(summary.savingsLiability)}`
                        : "—"}
                    </TableCell>
                  </TableRow>
                  <TableRow className="cursor-pointer border-border/50 hover:bg-muted/50" onClick={() => navigate("/loans")}>
                    <TableCell className="py-2.5 text-xs font-semibold">Pinjaman Aktif</TableCell>
                    <TableCell className="py-2.5 text-right text-sm font-bold tabular-nums">
                      {summary ? formatRupiah(summary.totalActiveLoans) : "—"}
                    </TableCell>
                    <TableCell className="py-2.5 text-right text-xs text-muted-foreground">
                      {summary && summary.overdueCount > 0 ? `${summary.overdueCount} menunggak` : "Semua lancar"}
                    </TableCell>
                  </TableRow>
                  <TableRow className="cursor-pointer border-border/50 hover:bg-muted/50" onClick={() => navigate("/loans")}>
                    <TableCell className="py-2.5 text-xs font-semibold">Angsuran Bulan Ini</TableCell>
                    <TableCell className="py-2.5 text-right text-sm font-bold tabular-nums">
                      {summary ? formatRupiah(summary.monthlyPayments) : "—"}
                    </TableCell>
                    <TableCell className="py-2.5 text-right text-xs text-muted-foreground">
                      {summary ? `Bulan lalu ${formatRupiahRingkas(summary.previous.monthlyPayments)}` : "—"}
                    </TableCell>
                  </TableRow>
                  <TableRow className="cursor-pointer border-border/50 hover:bg-muted/50" onClick={() => navigate("/members")}>
                    <TableCell className="py-2.5 text-xs font-semibold">Jumlah Anggota</TableCell>
                    <TableCell className="py-2.5 text-right text-sm font-bold tabular-nums">
                      {summary ? summary.memberCount.toLocaleString("id-ID") : "—"}
                    </TableCell>
                    <TableCell className="py-2.5 text-right text-xs text-muted-foreground">
                      {memberDiff === 0 ? "Stabil dari bulan lalu" : `${memberDiff > 0 ? "+" : ""}${memberDiff} bulan ini`}
                    </TableCell>
                  </TableRow>
                  {pasar && (
                    <TableRow className="cursor-pointer border-border/50 hover:bg-muted/50" onClick={() => navigate("/reports/pasar")}>
                      <TableCell className="py-2.5 text-xs font-semibold">Setoran Pasar Hari Ini</TableCell>
                      <TableCell className="py-2.5 text-right text-sm font-bold tabular-nums">
                        {formatRupiah(pasar.setoranHariIni)}
                      </TableCell>
                      <TableCell className="py-2.5 text-right text-xs text-muted-foreground">
                        {pasar.batchBelumDiverifikasi} batch tunggu · tunggakan {formatRupiahRingkas(pasar.totalTunggakan)}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}
          </div>

          {/* Capital & Compliance Compact Panel */}
          <div className={`${GLASS} space-y-3 lg:col-span-5`}>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold text-foreground">Modal Sendiri &amp; Kepatuhan</h3>
              {capital && (
                <span className="text-sm font-bold tabular-nums text-foreground">
                  {formatRupiahRingkas(capital.modalSendiri)}
                </span>
              )}
            </div>

            {!capital ? (
              <Skeleton className="h-36 w-full rounded-xl" />
            ) : (
              <div className="space-y-3">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Rasio modal terhadap aset (acuan ≥ 10%)</span>
                    <span className="font-semibold tabular-nums">{percent(capital.rasioModalSendiriAset)}</span>
                  </div>
                  <Meter
                    pct={capitalRatio ?? 0}
                    marker={CAPITAL_RATIO_MIN}
                    color={capitalRatio !== null && capitalRatio < CAPITAL_RATIO_MIN ? STATUS.critical : SERIES.primary}
                    label="Rasio modal sendiri terhadap aset"
                  />
                </div>

                {capital.komposisi.length > 0 && (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 border-t border-border/60 pt-2 text-xs">
                    {capital.komposisi.map((k) => (
                      <div key={k.equityClass} className="flex justify-between gap-1">
                        <span className="truncate text-muted-foreground">{EQUITY_CLASS_LABELS[k.equityClass]}</span>
                        <span className="shrink-0 font-medium tabular-nums">{formatRupiahSingkat(Number(k.amount))}</span>
                      </div>
                    ))}
                  </div>
                )}

                {capital.audit.applies && (
                  <div className="space-y-1 border-t border-border/60 pt-2">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Ambang audit akuntan publik</span>
                      <span className="font-semibold tabular-nums">{percent(capital.audit.progressPct)}</span>
                    </div>
                    <Meter
                      pct={Number(capital.audit.progressPct)}
                      color={capital.audit.reached ? STATUS.warning : SERIES.primary}
                      label="Progres ambang audit"
                    />
                  </div>
                )}

                {bmppBorrowers.length > 0 && (
                  <div className="space-y-1 border-t border-border/60 pt-2 text-xs">
                    <p className="font-semibold text-muted-foreground">Konsentrasi Pinjaman Tertinggi (BMPP)</p>
                    {bmppBorrowers.slice(0, 3).map((b) => (
                      <div key={b.memberId} className="flex justify-between gap-2">
                        <span className="truncate">{b.memberName}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {formatRupiahSingkat(Number(b.principal))} ({percent(b.usagePct)})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* GRUP 3: TREN TRANSAKSI & PERTUMBUHAN */}
      <section className="space-y-2.5" aria-label="Tren transaksi dan pertumbuhan">
        <SectionLabel title="Tren Transaksi & Pertumbuhan (12 Bulan)" icon={TrendingUp} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <TrendChart
              title="Pencairan vs Angsuran"
              data={growth}
              height={230}
              series={[
                { key: "disbursement", name: "Pencairan", color: SERIES.primary },
                { key: "repayment", name: "Angsuran", color: SERIES.secondary, dashed: true }
              ]}
            />
          </div>

          <div className={`${GLASS} lg:col-span-5`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-foreground">
                {secondaryTab === "capital"
                  ? "Modal Sendiri"
                  : secondaryTab === "savings"
                    ? "Arus Bersih Simpanan"
                    : "Anggota Baru"}
              </h3>
              <div className="inline-flex rounded-lg border border-border/70 bg-background/60 p-0.5 text-xs">
                {(
                  [
                    ["capital", "Modal"],
                    ["savings", "Simpanan"],
                    ["members", "Anggota"]
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSecondaryTab(key)}
                    className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                      secondaryTab === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {secondaryTab === "capital" ? (
              <ResponsiveContainer width="100%" height={230}>
                <AreaChart data={capitalTrend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="capFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={SERIES.primary} stopOpacity={0.28} />
                      <stop offset="95%" stopColor={SERIES.primary} stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={formatAngkaRingkas} tick={{ fontSize: 11 }} width={54} tickLine={false} axisLine={false} />
                  <Tooltip content={<ChartTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="value"
                    name="Modal Sendiri"
                    stroke={SERIES.primary}
                    strokeWidth={2.5}
                    fill="url(#capFill)"
                    dot={{ r: 3 }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : secondaryTab === "savings" ? (
              <ResponsiveContainer width="100%" height={230}>
                <BarChart data={growth} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={formatAngkaRingkas} tick={{ fontSize: 11 }} width={54} tickLine={false} axisLine={false} />
                  <Tooltip content={<ChartTooltip />} cursor={{ fillOpacity: 0.15 }} />
                  <ReferenceLine y={0} className="stroke-muted-foreground" />
                  <Bar dataKey="savingsNetFlow" name="Arus bersih" fill={SERIES.primary} radius={[5, 5, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height={230}>
                <BarChart data={growth} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} tickLine={false} axisLine={false} />
                  <Tooltip content={<ChartTooltip format="count" />} cursor={{ fillOpacity: 0.15 }} />
                  <Bar dataKey="newMembers" name="Anggota baru" fill={SERIES.secondary} radius={[5, 5, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </section>

      {/* GRUP 4: REKOMENDASI STRATEGIS */}
      <section className={GLASS} aria-label="Rekomendasi strategis">
        <div className="mb-2.5 flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 className="text-sm font-bold text-foreground">Rekomendasi Strategis</h2>
        </div>
        {suggestionsLoading ? (
          <div className="grid gap-2 md:grid-cols-2">
            <Skeleton className="h-8 w-full rounded-lg" />
            <Skeleton className="h-8 w-full rounded-lg" />
          </div>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2">
            {suggestions.map((s) => {
              const Icon = SUGGESTION_ICONS[s.tone];
              return (
                <li
                  key={s.id}
                  className="flex items-start gap-2.5 rounded-xl border border-border/50 bg-background/50 px-3 py-2 text-xs text-muted-foreground dark:border-white/10 dark:bg-white/[0.03]"
                >
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${SUGGESTION_COLORS[s.tone]}`} aria-hidden="true" />
                  <span>{s.text}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
