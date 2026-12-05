import { useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Activity, ChevronDown, ChevronUp } from "lucide-react";
import { DASHBOARD_RANGES, type DashboardRange, type PlatformDashboard } from "@siskop/types";
import { apiFetch } from "@/api/client";
import { useAuth } from "@/stores/auth";
import { PageHeader } from "@/components/shared/PageHeader";
import { FormError } from "@/components/shared/FormError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AttentionPanel } from "./dashboard/AttentionPanel";
import { GrowthVelocityPanel } from "./dashboard/GrowthVelocityPanel";
import { KpiCards } from "./dashboard/KpiCards";
import { LinePanel } from "./dashboard/LinePanel";
import { RegionPanel } from "./dashboard/RegionPanel";
import { ReferralPanel } from "./dashboard/ReferralPanel";
import { RevenuePanel } from "./dashboard/RevenuePanel";
import { buildPlatformDemoDashboard } from "./dashboard/demoData";
import { bucketLabel, hasTechnicalData, RANGE_LABEL, totalRequests } from "./dashboard/dashboardView";

const C = (n: number) => `hsl(var(--chart-${n}))`;

export function PlatformDashboardPage({ forceDemo = false }: { forceDemo?: boolean } = {}) {
  const role = useAuth((s) => s.user?.role);
  const [searchParams] = useSearchParams();
  const isDemo = import.meta.env.DEV && (forceDemo || searchParams.get("demo") === "1");
  const [range, setRange] = useState<DashboardRange>("30d");
  const [showItCharts, setShowItCharts] = useState<boolean | null>(null);

  const query = useQuery({
    queryKey: ["platform", "dashboard", range],
    queryFn: () => apiFetch<PlatformDashboard>(`/platform/dashboard?range=${range}`),
    placeholderData: keepPreviousData,
    enabled: !isDemo && role === "super_admin"
  });

  if (!isDemo && role !== "super_admin") return <Navigate to="/dashboard" replace />;

  const data = isDemo ? buildPlatformDemoDashboard(range) : query.data;
  const isPending = isDemo ? false : query.isPending;
  const isFetching = isDemo ? false : query.isFetching;
  const isError = isDemo ? false : query.isError;
  const error = query.error;
  const refetch = query.refetch;

  const header = (
    <PageHeader
      title="Dashboard platform"
      description="Ringkasan eksekutif bisnis, pertumbuhan koperasi, kontribusi mitra, dan kesehatan sistem"
      actions={
        <div className="flex items-center gap-2">
          {isDemo ? <Badge variant="outline">Mode Demo Lokal</Badge> : null}
          <span aria-live="polite" className="text-xs text-muted-foreground">
            {isFetching && !isPending ? "Memperbarui…" : ""}
          </span>
          <div className="flex gap-1" role="group" aria-label="Rentang waktu">
            {DASHBOARD_RANGES.map((r) => (
              <Button
                key={r}
                size="sm"
                variant={range === r ? "default" : "outline"}
                aria-pressed={range === r}
                onClick={() => setRange(r)}
              >
                {RANGE_LABEL[r]}
              </Button>
            ))}
          </div>
        </div>
      }
    />
  );

  if (isError) {
    return (
      <div className="space-y-5">
        {header}
        <FormError error={error instanceof Error ? error.message : "Gagal memuat dashboard"} />
        <Button variant="outline" onClick={() => void refetch()}>
          Coba lagi
        </Button>
      </div>
    );
  }

  if (isPending || !data) {
    return (
      <div className="space-y-5">
        {header}
        <Skeleton className="h-12 w-full" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
          <Skeleton className="h-[310px]" />
          <Skeleton className="h-[310px]" />
        </div>
      </div>
    );
  }

  const label = <T extends { bucket: string }>(rows: T[]) => rows.map((r) => ({ ...r, label: bucketLabel(r.bucket) }));
  const technical = label(data.performance.technical).map((p) => ({
    ...p,
    errorPct: Math.round(p.errorRate * 1000) / 10
  }));

  const reqTotal = totalRequests(data.performance.technical);
  const totalActions = data.performance.activity.reduce((sum, p) => sum + p.actions, 0);
  const latestTech = [...data.performance.technical].reverse().find((p) => p.requests > 0);
  const latestErrPct = latestTech ? `${(Math.round(latestTech.errorRate * 1000) / 10).toFixed(1).replace(".", ",")}%` : "0,0%";
  const latestP95 = latestTech?.p95Ms !== null && latestTech?.p95Ms !== undefined ? `${Math.round(latestTech.p95Ms)} ms` : "-";
  const hasErrorAlert = data.attention.some((item) => item.kind === "ERROR_RATE");
  const itExpanded = showItCharts ?? hasErrorAlert;

  return (
    <div className="space-y-5">
      {header}

      {/* 1. Action & Risk Strip */}
      <AttentionPanel items={data.attention} />

      {/* 2. North-Star KPI Strip */}
      <KpiCards kpis={data.kpis} revenue={data.revenue} performance={data.performance} />

      {/* 3. Revenue & Acquisition Engine (65% / 35%) */}
      <section aria-label="Pendapatan dan kanal referral" className="grid gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <RevenuePanel revenue={data.revenue} />
        <ReferralPanel
          referrals={data.referrals}
          totalTenants={data.kpis.tenants}
          revenueThisMonth={data.revenue.thisMonth}
        />
      </section>

      {/* 4. Growth Velocity & Market Penetration (50% / 50%) */}
      <section aria-label="Pertumbuhan dan sebaran wilayah" className="grid gap-4 lg:grid-cols-2">
        <GrowthVelocityPanel growth={data.growth} members={data.members} />
        <RegionPanel regions={data.regions} />
      </section>

      {/* 5. System Health & Usage (Compact IT Strip + Collapsible Charts) */}
      <section aria-labelledby="section-it" className="space-y-3">
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
              >
                <Activity className="h-4 w-4" />
              </span>
              <div>
                <h2 id="section-it" className="text-sm font-bold text-foreground">
                  Kesehatan Sistem &amp; Aktivitas
                </h2>
                <p className="text-xs text-muted-foreground">
                  Telemetri API dan aktivitas tercatat ({RANGE_LABEL[range]})
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 text-xs tabular-nums">
              <div>
                <span className="block text-muted-foreground">Total request</span>
                <strong className="text-sm font-bold text-foreground">{reqTotal.toLocaleString("id-ID")}</strong>
              </div>
              <div>
                <span className="block text-muted-foreground">Error 5xx</span>
                <strong className={hasErrorAlert ? "text-sm font-bold text-destructive" : "text-sm font-bold text-foreground"}>
                  {latestErrPct}
                </strong>
              </div>
              <div>
                <span className="block text-muted-foreground">Latensi p95</span>
                <strong className="text-sm font-bold text-foreground">{latestP95}</strong>
              </div>
              <div>
                <span className="block text-muted-foreground">Aksi tercatat</span>
                <strong className="text-sm font-bold text-foreground">{totalActions.toLocaleString("id-ID")}</strong>
              </div>
            </div>

            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-expanded={itExpanded}
              onClick={() => setShowItCharts(!itExpanded)}
            >
              {itExpanded ? (
                <>
                  Sembunyikan grafik <ChevronUp className="h-4 w-4" aria-hidden="true" />
                </>
              ) : (
                <>
                  Lihat grafik performa <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </Button>
          </CardContent>
        </Card>

        {itExpanded ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <LinePanel
              title="Aktivitas tercatat"
              description={`Aksi per ${range === "12m" ? "bulan" : "hari"} · Aktif 7 hari: ${data.performance.activeTenants7d}, 30 hari: ${data.performance.activeTenants30d}`}
              data={label(data.performance.activity)}
              series={[{ key: "actions", name: "Aksi tercatat", color: C(1) }]}
            />
            <LinePanel
              title="Latensi API (p50 & p95)"
              description="Rata-rata berbobot dalam milidetik"
              data={technical}
              series={[
                { key: "p50Ms", name: "p50", color: C(4) },
                { key: "p95Ms", name: "p95", color: C(2), dashed: true }
              ]}
              empty={hasTechnicalData(data.performance.technical) ? undefined : "Telemetri baru mulai terkumpul sejak fitur ini dirilis."}
              formatValue={(n) => `${n} ms`}
            />
            <div className="lg:col-span-2">
              <LinePanel
                title="Tingkat error 5xx"
                description={`Persentase respons 5xx · Total request: ${reqTotal.toLocaleString("id-ID")}`}
                data={technical}
                series={[{ key: "errorPct", name: "Error 5xx", color: C(5), dashed: true }]}
                empty={hasTechnicalData(data.performance.technical) ? undefined : "Telemetri baru mulai terkumpul sejak fitur ini dirilis."}
                formatValue={(n) => `${n}%`}
              />
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
