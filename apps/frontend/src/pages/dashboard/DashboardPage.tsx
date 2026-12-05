import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import type {
  CapitalDashboard,
  DashboardFinances,
  DashboardSummary,
  GrowthPoint,
  LoanQualityDashboard,
  MemberRegistrationRequest,
  PasarDashboard
} from "@siskop/types";
import { apiFetch, apiFetchPage, ApiRequestError } from "@/api/client";
import { buildAiSuggestions } from "@/lib/aiSuggestions";
import { ALL_UNITS } from "@/lib/unit";
import { useUnitScope } from "@/stores/unit-scope";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { UnitSelector } from "@/components/layout/Topbar";
import { useAccessibleUnits } from "@/hooks/useAccessibleUnits";
import { usePermissions } from "@/hooks/usePermissions";
import { useEntitlements, useSubscription } from "@/hooks/useEntitlements";
import { buildAttentionItems } from "./attention";
import { TenantDashboardView } from "./TenantDashboardView";
import { buildTenantDemoBundle } from "./tenantDemoData";

const OPERATIONS_REFRESH_MS = 30_000;
const MANAGEMENT_STALE_MS = 24 * 60 * 60_000;

export function DashboardPage({ forceDemo = false }: { forceDemo?: boolean } = {}) {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const isDemo = import.meta.env.DEV && (forceDemo || searchParams.get("demo") === "1");

  const { data: units } = useAccessibleUnits();
  const unitId = useUnitScope((s) => s.unitId);
  const { can } = usePermissions();
  const { isLocked, isLoading: entitlementsLoading } = useEntitlements();
  const subscription = useSubscription();
  const unitQuery = unitId === ALL_UNITS ? "" : `?unitId=${encodeURIComponent(unitId)}`;

  const summaryQuery = useQuery({
    queryKey: ["dashboard", "summary", unitId],
    queryFn: () => apiFetch<DashboardSummary>(`/dashboard/summary${unitQuery}`),
    enabled: !isDemo,
    refetchInterval: OPERATIONS_REFRESH_MS
  });
  const canSeeFinances = isDemo || can("reports", "read");
  const financesQuery = useQuery({
    queryKey: ["dashboard", "finances", unitId],
    queryFn: () => apiFetch<DashboardFinances>(`/dashboard/finances${unitQuery}`),
    enabled: !isDemo && canSeeFinances,
    refetchInterval: OPERATIONS_REFRESH_MS
  });
  const growthQuery = useQuery({
    queryKey: ["dashboard", "growth", unitId],
    queryFn: () => apiFetch<GrowthPoint[]>(`/dashboard/growth${unitQuery}`),
    enabled: !isDemo,
    staleTime: MANAGEMENT_STALE_MS
  });
  const capitalQuery = useQuery({
    queryKey: ["dashboard", "capital", unitId],
    queryFn: () => apiFetch<CapitalDashboard>(`/dashboard/capital${unitQuery}`),
    enabled: !isDemo,
    staleTime: MANAGEMENT_STALE_MS
  });
  const qualityQuery = useQuery({
    queryKey: ["dashboard", "loan-quality", unitId],
    queryFn: () => apiFetch<LoanQualityDashboard>(`/dashboard/loan-quality${unitQuery}`),
    enabled: !isDemo,
    refetchInterval: OPERATIONS_REFRESH_MS
  });
  const pasarQuery = useQuery({
    queryKey: ["dashboard", "pasar"],
    queryFn: () => apiFetch<PasarDashboard>("/dashboard/pasar"),
    enabled: !isDemo && !entitlementsLoading && !isLocked("unit_pasar"),
    refetchInterval: OPERATIONS_REFRESH_MS,
    retry: (count, err) => (err instanceof ApiRequestError && err.code === "FEATURE_NOT_ENTITLED" ? false : count < 3)
  });
  const registrationsQuery = useQuery({
    queryKey: ["members", "registration-requests", "pending-count"],
    queryFn: () => apiFetchPage<MemberRegistrationRequest[]>("/members/registration-requests?status=PENDING&page=1&limit=1"),
    enabled: !isDemo && can("members", "read") && !entitlementsLoading && !isLocked("self_registration"),
    refetchInterval: OPERATIONS_REFRESH_MS,
    retry: false
  });

  const demo = isDemo ? buildTenantDemoBundle() : null;
  const summary = demo ? demo.summary : summaryQuery.data;
  const finances = demo ? demo.finances : financesQuery.data;
  const capital = demo ? demo.capital : capitalQuery.data;
  const quality = demo ? demo.quality : qualityQuery.data;
  const pasar = demo ? demo.pasar : pasarQuery.data;
  const growth = demo ? demo.growth : (growthQuery.data ?? []);
  const pendingRegistrations = demo ? demo.pendingRegistrations : registrationsQuery.data?.meta.total;
  const canSeeLoans = isDemo || can("loans", "read");

  const suggestions = buildAiSuggestions(
    summary,
    growth.map((g) => ({ month: g.month, value: parseFloat(g.disbursement) })),
    growth.map((g) => ({ month: g.month, value: parseFloat(g.repayment) })),
    { capital, loanQuality: quality }
  );

  const attentionItems = buildAttentionItems({
    summary,
    quality,
    capital,
    pasar,
    subscription: isDemo ? null : subscription.data,
    pendingRegistrations,
    canSeeLoans,
    route: (href, feature) => (!isDemo && feature && isLocked(feature) ? `/langganan?fitur=${feature}` : href)
  });

  const selectionLabel = isDemo
    ? "Koperasi Barokah · Konsolidasi"
    : units?.find((unit) => unit.id === unitId)?.name ?? "Semua unit";

  const header = (
    <PageHeader
      title="Beranda"
      description={`Ringkasan eksekutif koperasi (${selectionLabel})`}
      actions={
        <div className="flex items-center gap-2">
          {isDemo ? (
            <Badge variant="outline">Mode Demo Lokal</Badge>
          ) : (
            <>
              <UnitSelector />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void queryClient.invalidateQueries({ queryKey: ["dashboard"] })}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Perbarui
              </Button>
            </>
          )}
        </div>
      }
    />
  );

  if (!isDemo && summaryQuery.isPending) {
    return (
      <div className="space-y-5">
        {header}
        <Skeleton className="h-12 w-full" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Skeleton className="h-[340px]" />
          <Skeleton className="h-[340px]" />
        </div>
      </div>
    );
  }

  return (
    <TenantDashboardView
      header={header}
      attention={attentionItems}
      summary={summary}
      finances={finances}
      quality={quality}
      capital={capital}
      pasar={pasar}
      growth={growth}
      suggestions={suggestions}
      canSeeLoans={canSeeLoans}
    />
  );
}
