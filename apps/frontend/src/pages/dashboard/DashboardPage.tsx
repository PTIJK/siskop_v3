import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
  RefreshCw,
  ShieldAlert,
  TrendingUp
} from "lucide-react";
import {
  EQUITY_CLASS_LABELS,
  type CapitalDashboard,
  type DashboardFinances,
  type DashboardSummary,
  type GrowthPoint,
  type KspClass,
  type LoanQualityDashboard,
  type MemberRegistrationRequest,
  type PasarDashboard
} from "@siskop/types";
import { apiFetch, apiFetchPage, ApiRequestError } from "@/api/client";
import { formatAngkaRingkas, formatRupiah, formatRupiahRingkas } from "@/lib/format";
import { buildAiSuggestions, type SuggestionTone } from "@/lib/aiSuggestions";
import { ALL_UNITS } from "@/lib/unit";
import { useUnitScope } from "@/stores/unit-scope";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { UnitSelector } from "@/components/layout/Topbar";
import { useAccessibleUnits } from "@/hooks/useAccessibleUnits";
import { usePermissions } from "@/hooks/usePermissions";
import { useEntitlements, useSubscription } from "@/hooks/useEntitlements";
import { KOL_ORDER, kolText } from "@/components/shared/KOLBadge";
import { KOL_COLORS, SERIES, STATUS } from "./chartColors";
import { AttentionPanel } from "./AttentionPanel";
import { buildAttentionItems } from "./attention";
import { TrendChart } from "./TrendChart";

const GLASS =
  "rounded-xl border border-border bg-card/90 p-5 shadow-sm backdrop-blur-md dark:border-white/[0.08] dark:bg-card/85";

const OPERATIONS_REFRESH_MS = 30_000;
const MANAGEMENT_STALE_MS = 24 * 60 * 60_000;
const CAPITAL_RATIO_MIN = 10;
const NPL_MAX = 5;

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

const formatter = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });
const localTime = new Intl.DateTimeFormat("id-ID", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Jakarta"
});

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

function loanTrendTitle(growth: { repayment: number }[]) {
  const current = growth.at(-1)?.repayment;
  const previous = growth.at(-2)?.repayment;
  if (current === undefined || previous === undefined || (!current && !previous)) return "Pencairan vs Angsuran";
  if (!previous || current >= previous * 3) return `Angsuran ${formatRupiahRingkas(current)} bulan ini`;
  const change = ((current - previous) / previous) * 100;
  if (Math.abs(change) < 0.05) return "Angsuran stabil dari bulan lalu";
  return `Angsuran ${change > 0 ? "naik" : "turun"} ${formatter.format(Math.abs(change))}%`;
}

export function DashboardPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [months, setMonths] = useState(6);
  const [secondaryTab, setSecondaryTab] = useState<SecondaryTab>("capital");
  const { data: units } = useAccessibleUnits();
  const unitId = useUnitScope((s) => s.unitId);
  const { can } = usePermissions();
  const { isLocked, isLoading: entitlementsLoading } = useEntitlements();
  const subscription = useSubscription();
  const unitQuery = unitId === ALL_UNITS ? "" : `?unitId=${encodeURIComponent(unitId)}`;

  const summaryQuery = useQuery({
    queryKey: ["dashboard", "summary", unitId],
    queryFn: () => apiFetch<DashboardSummary>(`/dashboard/summary${unitQuery}`),
    refetchInterval: OPERATIONS_REFRESH_MS
  });
  const canSeeFinances = can("reports", "read");
  const financesQuery = useQuery({
    queryKey: ["dashboard", "finances", unitId],
    queryFn: () => apiFetch<DashboardFinances>(`/dashboard/finances${unitQuery}`),
    enabled: canSeeFinances,
    refetchInterval: OPERATIONS_REFRESH_MS
  });
  const growthQuery = useQuery({
    queryKey: ["dashboard", "growth", unitId],
    queryFn: () => apiFetch<GrowthPoint[]>(`/dashboard/growth${unitQuery}`),
    staleTime: MANAGEMENT_STALE_MS
  });
  const capitalQuery = useQuery({
    queryKey: ["dashboard", "capital", unitId],
    queryFn: () => apiFetch<CapitalDashboard>(`/dashboard/capital${unitQuery}`),
    staleTime: MANAGEMENT_STALE_MS
  });
  const qualityQuery = useQuery({
    queryKey: ["dashboard", "loan-quality", unitId],
    queryFn: () => apiFetch<LoanQualityDashboard>(`/dashboard/loan-quality${unitQuery}`),
    refetchInterval: OPERATIONS_REFRESH_MS
  });
  const pasarQuery = useQuery({
    queryKey: ["dashboard", "pasar"],
    queryFn: () => apiFetch<PasarDashboard>("/dashboard/pasar"),
    enabled: !entitlementsLoading && !isLocked("unit_pasar"),
    refetchInterval: OPERATIONS_REFRESH_MS,
    retry: (count, err) => (err instanceof ApiRequestError && err.code === "FEATURE_NOT_ENTITLED" ? false : count < 3)
  });
  const registrationsQuery = useQuery({
    queryKey: ["members", "registration-requests", "pending-count"],
    queryFn: () => apiFetchPage<MemberRegistrationRequest[]>("/members/registration-requests?status=PENDING&page=1&limit=1"),
    enabled: can("members", "read") && !entitlementsLoading && !isLocked("self_registration"),
    refetchInterval: OPERATIONS_REFRESH_MS,
    retry: false
  });

  const summary = summaryQuery.data;
  const finances = financesQuery.data;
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
  const displayedGrowth = growth.slice(-months);
  const capitalTrend = (capital?.trend ?? []).map((p) => ({ month: p.month, value: parseFloat(p.value) })).slice(-months);
  const selectedTrend = secondaryTab === "capital" ? capitalQuery : growthQuery;
  const hasLoanActivity = displayedGrowth.some((row) => row.disbursement || row.repayment);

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

  const selectionLabel = units?.find((unit) => unit.id === unitId)?.name ?? "Semua unit";
  const kolRows = KOL_ORDER.map(
    (category) => quality?.byKol.find((k) => k.category === category) ?? { category, count: 0, outstanding: "0" }
  );
  const totalKolCount = kolRows.reduce((s, r) => s + r.count, 0);
  const totalKolOutstanding = Number(quality?.totalOutstanding ?? 0);
  const nplNum = quality?.nplRatio != null ? Number(quality.nplRatio) : null;
  const nplPrincipal =
    quality?.byKol
      .filter((row) => ["KURANG_LANCAR", "DIRAGUKAN", "MACET"].includes(row.category))
      .reduce((sum, row) => sum + Number(row.outstanding), 0) ?? 0;
  const reserveCoverage =
    finances && nplPrincipal > 0 ? `${formatter.format((Number(finances.riskReserve) / nplPrincipal) * 100)}%` : "0%";
  const capitalRatio = capital?.rasioModalSendiriAset ? Number(capital.rasioModalSendiriAset) : null;
  const bmppBorrowers = (capital?.bmpp.topBorrowers ?? []).filter((b) => b.usagePct !== null).slice(0, 3);
  const cash = finances?.cashBalance;
  const shu = finances?.yearToDateSurplus;
  const savingsLiability = Number(summary?.savingsLiability ?? 0);
  const cashShare = cash != null && Number(cash) >= 0 && savingsLiability > 0 ? (Number(cash) / savingsLiability) * 100 : null;
  const activity = summary?.memberActivity;
  const memberChange = activity ? activity.current - activity.previous : 0;
  const kol2 = quality?.byKol.find((row) => row.category === "DALAM_PERHATIAN");
  const showRegulatoryReports = canSeeFinances && !entitlementsLoading && !isLocked("reports_regulatory");

  function refreshDashboard() {
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    void queryClient.invalidateQueries({ queryKey: ["members", "registration-requests", "pending-count"] });
  }

  return (
    <div className="space-y-6">
      {/* Compact Executive Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-bold tracking-tight text-foreground">Ringkasan Eksekutif</h1>
          <Badge variant="outline" className="bg-card/70 backdrop-blur-sm">
            {selectionLabel}
          </Badge>
          {capital && (
            <Badge variant="outline" className="bg-card/70 backdrop-blur-sm">
              {KSP_CLASS_LABEL[capital.klasifikasi]}
            </Badge>
          )}
          {(summary?.odsVerifiedAt || summary?.jatimVerifiedAt) && (
            <Badge variant="ok">Terverifikasi {summary.odsVerifiedAt ? "ODS" : "Diskop Jatim"}</Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          {summaryQuery.dataUpdatedAt > 0 && (
            <span className="text-xs text-muted-foreground">
              {summaryQuery.isFetching ? "Memperbarui…" : `Update ${localTime.format(summaryQuery.dataUpdatedAt)} WIB`}
            </span>
          )}
          <UnitSelector className="h-9 w-auto bg-card/80 md:hidden" />
          <Button variant="outline" size="sm" onClick={refreshDashboard} disabled={summaryQuery.isFetching}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Perbarui
          </Button>
        </div>
      </div>

      <section className={`${GLASS} space-y-3`} aria-labelledby="loan-quality-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="loan-quality-heading" className="text-sm font-bold text-foreground">Kualitas Pinjaman (KOL)</h2>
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
            {finances && (
              <span className="rounded-lg border border-border/60 bg-background/60 px-2.5 py-1 font-semibold tabular-nums dark:border-white/10">
                Cadangan: {formatRupiahRingkas(finances.riskReserve)} ({reserveCoverage})
              </span>
            )}
            <button
              type="button"
              onClick={() => navigate("/loans/overdue")}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold text-primary hover:underline"
            >
              Tunggakan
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
                    style={{ flexGrow: Math.max(1, Number(r.outstanding)), backgroundColor: KOL_COLORS[r.category] }}
                    title={`${kolText(r.category)}: ${r.count} pinjaman (${formatRupiahRingkas(r.outstanding)})`}
                  />
                ))}
            </div>

            <Table aria-label="Tabel kolektibilitas pinjaman">
              <TableHeader>
                <TableRow className="border-border/60">
                  <TableHead className="h-8 text-xs">Kolektibilitas</TableHead>
                  <TableHead className="h-8 text-right text-xs">Pinjaman</TableHead>
                  <TableHead className="h-8 text-right text-xs">Baki Debet</TableHead>
                  <TableHead className="h-8 text-right text-xs">Porsi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {kolRows.map((r) => {
                  const share = totalKolOutstanding > 0 ? (Number(r.outstanding) / totalKolOutstanding) * 100 : 0;
                  const filter = new URLSearchParams({ kolCategory: r.category });
                  if (unitId !== ALL_UNITS) filter.set("unitId", unitId);
                  const canOpenLoans = can("loans", "read");
                  return (
                    <TableRow key={r.category} className="relative border-border/50">
                      <TableCell className="py-1.5 text-xs font-medium">
                        <span className="inline-flex items-center gap-2">
                          <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: KOL_COLORS[r.category] }} aria-hidden="true" />
                          {canOpenLoans ? (
                            <Link to={`/loans?${filter}`}
                              className="text-primary underline underline-offset-2 after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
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

            <div className="grid grid-cols-1 gap-3 border-t border-border/60 pt-2.5 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-xs font-semibold text-muted-foreground">Eksposur KOL 3–5 per Produk</p>
                <div className="space-y-1 text-xs">
                  {(quality?.nplBreakdown?.filter((r) => r.dimension === "product") ?? []).slice(0, 3).map((row) => (
                    <div key={row.id} className="flex justify-between gap-2">
                      <span className="truncate">{row.name}</span>
                      <span className="shrink-0 font-semibold tabular-nums">{formatRupiahRingkas(row.outstanding)}</span>
                    </div>
                  ))}
                  {!(quality?.nplBreakdown?.some((r) => r.dimension === "product")) && (
                    <p className="text-muted-foreground">Tidak ada eksposur KOL 3–5.</p>
                  )}
                </div>
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold text-muted-foreground">Tunggakan Terbesar</p>
                <div className="space-y-1 text-xs">
                  {(quality?.topOverdue ?? []).slice(0, 3).map((l) => (
                    <button
                      key={l.loanId}
                      type="button"
                      onClick={() => navigate(`/loans/${l.loanId}`)}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-muted"
                    >
                      <span className="truncate font-medium text-foreground">{l.memberName}</span>
                      <span className="shrink-0 font-bold tabular-nums text-destructive">
                        {formatRupiahRingkas(l.outstanding)}
                      </span>
                    </button>
                  ))}
                  {!(quality?.topOverdue?.length) && <p className="text-muted-foreground">Tidak ada tunggakan.</p>}
                </div>
              </div>
            </div>
          </>
        )}
      </section>

      <section className="space-y-2.5" aria-label="Tren modal, simpanan, dan anggota">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionLabel title="Tren Modal, Simpanan & Anggota" icon={TrendingUp} />
          <div role="group" aria-label="Periode tren" className="inline-flex rounded-lg border border-border/70 bg-background/60 p-0.5 text-xs dark:border-white/10">
            {[3, 6, 12].map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={months === m}
                onClick={() => setMonths(m)}
                className={`rounded-md px-2 py-0.5 font-semibold transition-colors ${
                  months === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {m} bln
              </button>
            ))}
          </div>
        </div>
        <div className={GLASS}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-foreground">
              {secondaryTab === "capital"
                ? "Modal Sendiri"
                : secondaryTab === "savings"
                  ? "Arus Bersih Simpanan"
                  : "Anggota Baru"}
            </h3>
            <div role="group" aria-label="Indikator tren" className="inline-flex rounded-lg border border-border/70 bg-background/60 p-0.5 text-xs dark:border-white/10">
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
                  aria-pressed={secondaryTab === key}
                  onClick={() => setSecondaryTab(key)}
                  className={`rounded-md px-2.5 py-0.5 font-semibold transition-colors ${
                    secondaryTab === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {selectedTrend.isPending ? (
            <Skeleton className="h-[230px] w-full" />
          ) : selectedTrend.isError ? (
            <p role="alert" className="py-10 text-center text-sm text-muted-foreground">Grafik belum bisa dimuat.</p>
          ) : secondaryTab === "capital" ? (
            <ResponsiveContainer width="100%" height={230}>
              <AreaChart data={capitalTrend} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="capFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={SERIES.primary} stopOpacity={0.28} />
                    <stop offset="95%" stopColor={SERIES.primary} stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} dy={4} />
                <YAxis tickFormatter={formatAngkaRingkas} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} width={58} tickLine={false} axisLine={false} />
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
              <BarChart data={displayedGrowth} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} dy={4} />
                <YAxis tickFormatter={formatAngkaRingkas} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} width={58} tickLine={false} axisLine={false} />
                <Tooltip content={<ChartTooltip />} cursor={{ fillOpacity: 0.15 }} />
                <ReferenceLine y={0} className="stroke-muted-foreground" />
                <Bar dataKey="savingsNetFlow" name="Arus bersih" fill={SERIES.primary} radius={[5, 5, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <ResponsiveContainer width="100%" height={230}>
              <BarChart data={displayedGrowth} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} dy={4} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} width={36} tickLine={false} axisLine={false} />
                <Tooltip content={<ChartTooltip format="count" />} cursor={{ fillOpacity: 0.15 }} />
                <Bar dataKey="newMembers" name="Anggota baru" fill={SERIES.secondary} radius={[5, 5, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      <section className="space-y-2.5" aria-label="Posisi keuangan dan permodalan">
        <SectionLabel title="Posisi Keuangan & Permodalan" icon={TrendingUp} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className={`${GLASS} lg:col-span-7`}>
            <h3 className="mb-2 text-sm font-bold text-foreground">Ringkasan Posisi Koperasi</h3>
            {summaryQuery.isPending ? (
              <Skeleton className="h-44 w-full rounded-xl" />
            ) : (
              <Table aria-label="Ringkasan posisi koperasi">
                <TableHeader>
                  <TableRow className="border-border/60">
                    <TableHead className="h-8 text-xs">Indikator</TableHead>
                    <TableHead className="h-8 text-right text-xs">Nilai</TableHead>
                    <TableHead className="h-8 text-right text-xs">Keterangan</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {canSeeFinances && (
                    <TableRow
                      className="cursor-pointer border-border/50 hover:bg-muted/50"
                      onClick={() => showRegulatoryReports && navigate("/reports/regulatory?tab=arus-kas")}
                    >
                      <TableCell className="py-2 text-xs font-semibold">Kas Hari Ini</TableCell>
                      <TableCell className="py-2 text-right text-sm font-bold tabular-nums">
                        {cash != null ? formatRupiah(cash) : "—"}
                      </TableCell>
                      <TableCell className="py-2 text-right text-xs text-muted-foreground">
                        {cashShare != null ? `${formatter.format(cashShare)}% dari simpanan sukarela` : "Saldo kas & bank"}
                      </TableCell>
                    </TableRow>
                  )}
                  {canSeeFinances && (
                    <TableRow
                      className="cursor-pointer border-border/50 hover:bg-muted/50"
                      onClick={() => showRegulatoryReports && navigate("/reports/regulatory?tab=laba-rugi")}
                    >
                      <TableCell className="py-2 text-xs font-semibold">SHU Tahun Berjalan</TableCell>
                      <TableCell className={`py-2 text-right text-sm font-bold tabular-nums ${Number(shu) < 0 ? "text-destructive" : ""}`}>
                        {shu != null ? formatRupiah(shu) : "—"}
                      </TableCell>
                      <TableCell className="py-2 text-right text-xs text-muted-foreground">
                        {finances?.yearToDateIncome != null && finances.yearToDateExpenses != null
                          ? `Pendapatan ${formatRupiahRingkas(finances.yearToDateIncome)} · Beban ${formatRupiahRingkas(finances.yearToDateExpenses)}`
                          : "—"}
                      </TableCell>
                    </TableRow>
                  )}
                  <TableRow className="cursor-pointer border-border/50 hover:bg-muted/50" onClick={() => navigate("/savings")}>
                    <TableCell className="py-2 text-xs font-semibold">Total Simpanan</TableCell>
                    <TableCell className="py-2 text-right text-sm font-bold tabular-nums">
                      {summary ? formatRupiah(summary.totalSavings) : "—"}
                    </TableCell>
                    <TableCell className="py-2 text-right text-xs text-muted-foreground">
                      {summary
                        ? `Modal ${formatRupiahRingkas(summary.savingsEquity)} · Sukarela ${formatRupiahRingkas(summary.savingsLiability)}`
                        : "—"}
                    </TableCell>
                  </TableRow>
                  <TableRow className="cursor-pointer border-border/50 hover:bg-muted/50" onClick={() => navigate("/loans")}>
                    <TableCell className="py-2 text-xs font-semibold">Pinjaman Aktif</TableCell>
                    <TableCell className="py-2 text-right text-sm font-bold tabular-nums">
                      {summary ? formatRupiah(summary.totalActiveLoans) : "—"}
                    </TableCell>
                    <TableCell className="py-2 text-right text-xs text-muted-foreground">
                      {kol2 ? `KOL 2: ${kol2.count} pinjaman (${formatRupiahRingkas(kol2.outstanding)})` : "Semua lancar"}
                    </TableCell>
                  </TableRow>
                  <TableRow className="cursor-pointer border-border/50 hover:bg-muted/50" onClick={() => navigate("/members")}>
                    <TableCell className="py-2 text-xs font-semibold">Anggota Aktif (30 Hari)</TableCell>
                    <TableCell className="py-2 text-right text-sm font-bold tabular-nums">
                      {activity ? `${activity.current} / ${summary?.memberCount ?? 0}` : (summary?.memberCount ?? "—")}
                    </TableCell>
                    <TableCell className="py-2 text-right text-xs text-muted-foreground">
                      {activity
                        ? `${memberChange > 0 ? "+" : ""}${memberChange} vs periode lalu`
                        : "Total anggota terdaftar"}
                    </TableCell>
                  </TableRow>
                  {pasar && (
                    <TableRow className="cursor-pointer border-border/50 hover:bg-muted/50" onClick={() => navigate("/reports/pasar")}>
                      <TableCell className="py-2 text-xs font-semibold">Setoran Pasar Hari Ini</TableCell>
                      <TableCell className="py-2 text-right text-sm font-bold tabular-nums">
                        {formatRupiah(pasar.setoranHariIni)}
                      </TableCell>
                      <TableCell className="py-2 text-right text-xs text-muted-foreground">
                        {pasar.batchBelumDiverifikasi} batch tunggu · tunggakan {formatRupiahRingkas(pasar.totalTunggakan)}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}
          </div>

          <div className={`${GLASS} flex flex-col justify-between space-y-3 lg:col-span-5`}>
            <div className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-bold text-foreground">Modal Sendiri &amp; Kepatuhan</h3>
                {capital && <span className="text-sm font-bold tabular-nums">{formatRupiahRingkas(capital.modalSendiri)}</span>}
              </div>

              {!capital ? (
                <Skeleton className="h-36 w-full rounded-xl" />
              ) : (
                <>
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
                          <span className="shrink-0 font-medium tabular-nums">{formatRupiahRingkas(k.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {(capital.audit.applies || bmppBorrowers.length > 0) && (
                    <details className="border-t border-border/60 pt-2.5 text-xs">
                      <summary className="cursor-pointer font-semibold text-muted-foreground hover:text-foreground">
                        Kepatuhan regulasi (Ambang Audit &amp; BMPP)
                      </summary>
                      <div className="mt-2.5 space-y-2.5">
                        {capital.audit.applies && (
                          <div className="space-y-1">
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Ambang audit akuntan publik (Rp5 M)</span>
                              <span className="font-semibold tabular-nums text-foreground">{percent(capital.audit.progressPct)}</span>
                            </div>
                            <Meter
                              pct={Number(capital.audit.progressPct)}
                              color={capital.audit.reached ? STATUS.warning : SERIES.primary}
                              label="Progres ambang audit"
                            />
                          </div>
                        )}
                        {bmppBorrowers.length > 0 && (
                          <div className="space-y-1">
                            <p className="font-semibold text-muted-foreground">Konsentrasi pinjaman tertinggi (BMPP)</p>
                            {bmppBorrowers.map((b) => (
                              <div key={b.memberId} className="flex justify-between gap-2">
                                <span className="truncate text-foreground">{b.memberName}</span>
                                <span className="shrink-0 tabular-nums text-muted-foreground">
                                  {formatRupiahRingkas(b.principal)} ({percent(b.usagePct)})
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </details>
                  )}
                </>
              )}
            </div>

            {canSeeFinances && (
              <div className="flex items-center justify-between border-t border-border/60 pt-2.5 text-xs">
                <span className="font-medium text-muted-foreground">Laporan RAT</span>
                <Link to="/reports?tab=rat" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                  Buka laporan RAT
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>
        </div>
      </section>

      {hasLoanActivity && (
        <TrendChart
          title={loanTrendTitle(growth)}
          description="Nilai pokok yang dicairkan dan pembayaran angsuran yang tercatat per bulan."
          data={displayedGrowth}
          height={230}
          series={[
            { key: "disbursement", name: "Pencairan", color: SERIES.primary },
            { key: "repayment", name: "Angsuran", color: SERIES.secondary, dashed: true }
          ]}
        />
      )}

      <section className="space-y-2.5" aria-label="Risiko dan prioritas utama">
        <SectionLabel title="Risiko & Prioritas Utama" icon={ShieldAlert} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <AttentionPanel
              items={attentionItems}
              isLoading={summaryQuery.isPending}
              isError={summaryQuery.isError}
              onRetry={refreshDashboard}
            />
          </div>
          <div className={`${GLASS} lg:col-span-7`}>
            <h3 className="mb-3 text-sm font-bold text-foreground">Rekomendasi &amp; Tindak Lanjut</h3>
            {suggestionsLoading ? (
              <div className="space-y-2.5">
                <Skeleton className="h-10 w-full rounded-lg" />
                <Skeleton className="h-10 w-full rounded-lg" />
              </div>
            ) : (
              <ul className="divide-y divide-border/60">
                {suggestions.map((s) => {
                  const Icon = SUGGESTION_ICONS[s.tone];
                  return (
                    <li key={s.id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${SUGGESTION_COLORS[s.tone]}`} aria-hidden="true" />
                      <span className="text-sm leading-relaxed text-foreground">{s.text}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
